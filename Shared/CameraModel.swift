import AppIntents
import AVFoundation
import Combine
import CoreMotion
import ImageIO
import Photos
import UIKit

final class CameraModel: NSObject, ObservableObject {
    enum Access { case unknown, granted, denied, noCamera }

    @Published var access: Access = .unknown
    @Published var guidance = Guidance()
    @Published var target: CGRect?              // the suggested frame, in screen space
    @Published var score: Int?
    @Published var zoom: CGFloat = 1
    @Published var zoomChoices: [CGFloat] = [1]
    @Published var hold: Hold = .portrait
    @Published var turn: Double = 0             // full turn of the phone, degrees anticlockwise
    @Published var showLevel = false
    @Published var lastPhoto: UIImage?
    @Published var blink = false
    @Published var notice: String?
    @Published var autoZoom: Bool {
        didSet {
            UserDefaults.standard.set(autoZoom, forKey: "autoZoom")
            let value = autoZoom
            videoQueue.async { self.autoZoomNow = value }
            shareSettings()
        }
    }
    @Published var autoShoot: Bool {
        didSet {
            UserDefaults.standard.set(autoShoot, forKey: "autoShoot")
            shareSettings()
        }
    }

    let session = AVCaptureSession()
    private let photoOutput = AVCapturePhotoOutput()
    private let videoOutput = AVCaptureVideoDataOutput()
    private let sessionQueue = DispatchQueue(label: "frame.session")
    private let videoQueue = DispatchQueue(label: "frame.video", qos: .userInitiated)
    private let motion = CMMotionManager()
    private var device: AVCaptureDevice?
    private var configured = false

    // Only touched on videoQueue
    private let analyzer = SceneAnalyzer()
    private var composer = Composer()
    private var lastRun: TimeInterval = 0
    private var holdNow: Hold = .portrait
    private var autoZoomNow = true

    // Only touched on the main queue
    private var lastShot: TimeInterval = 0
    private var pinchStart: CGFloat?

    override init() {
        let defaults = UserDefaults.standard
        defaults.register(defaults: ["autoZoom": true, "autoShoot": false])
        autoZoom = defaults.bool(forKey: "autoZoom")
        autoShoot = defaults.bool(forKey: "autoShoot")
        super.init()
        autoZoomNow = autoZoom
    }

    // MARK: Settings shared with the Lock Screen camera

    private var loadingShared = false

    private func shareSettings() {
        guard !loadingShared else { return }
        let settings = FrameLaunchSettings(autoZoom: autoZoom, autoShoot: autoShoot)
        Task { try? await FrameCaptureIntent.updateAppContext(settings) }
    }

    private func loadSharedSettings() {
        Task { @MainActor in
            guard let settings = try? await FrameCaptureIntent.appContext else { return }
            self.loadingShared = true
            self.autoZoom = settings.autoZoom
            self.autoShoot = settings.autoShoot
            self.loadingShared = false
        }
    }

    // MARK: Start and stop

    func start(locked: Bool) {
        if locked { loadSharedSettings() }
        AVCaptureDevice.requestAccess(for: .video) { allowed in
            guard allowed else {
                DispatchQueue.main.async { self.access = .denied }
                return
            }
            self.sessionQueue.async {
                if !self.configured { self.configure() }
                guard self.configured else { return }
                if !self.session.isRunning { self.session.startRunning() }
                DispatchQueue.main.async { self.access = .granted }
                // Ask for Photos now: the question can't be answered on a locked phone.
                if !locked, PHPhotoLibrary.authorizationStatus(for: .addOnly) == .notDetermined {
                    PHPhotoLibrary.requestAuthorization(for: .addOnly) { _ in }
                }
            }
        }
        motion.deviceMotionUpdateInterval = 1.0 / 30.0
        motion.startDeviceMotionUpdates()
    }

    func stop() {
        motion.stopDeviceMotionUpdates()
        sessionQueue.async {
            if self.session.isRunning { self.session.stopRunning() }
        }
    }

    private func configure() {
        let types: [AVCaptureDevice.DeviceType] = [
            .builtInTripleCamera, .builtInDualWideCamera, .builtInDualCamera, .builtInWideAngleCamera
        ]
        let found = types.lazy.compactMap {
            AVCaptureDevice.default($0, for: .video, position: .back)
        }.first
        guard let camera = found, let input = try? AVCaptureDeviceInput(device: camera) else {
            DispatchQueue.main.async { self.access = .noCamera }
            return
        }

        session.beginConfiguration()
        session.sessionPreset = .photo
        guard session.canAddInput(input) else {
            session.commitConfiguration()
            DispatchQueue.main.async { self.access = .noCamera }
            return
        }
        session.addInput(input)

        if session.canAddOutput(photoOutput) {
            session.addOutput(photoOutput)
        }
        videoOutput.alwaysDiscardsLateVideoFrames = true
        videoOutput.videoSettings = [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarFullRange
        ]
        videoOutput.setSampleBufferDelegate(self, queue: videoQueue)
        if session.canAddOutput(videoOutput) {
            session.addOutput(videoOutput)
        }
        if let connection = videoOutput.connection(with: .video),
           connection.isVideoRotationAngleSupported(90) {
            connection.videoRotationAngle = 90
        }
        session.commitConfiguration()

        // 24 megapixels where the phone has it: sharp, without huge files.
        let sizes = camera.activeFormat.supportedMaxPhotoDimensions
        let sensible = sizes.filter { Int($0.width) * Int($0.height) <= 25_000_000 }
        if let size = sensible.last ?? sizes.first {
            photoOutput.maxPhotoDimensions = size
        }

        device = camera
        configured = true
        setZoomNow(1, animated: false)

        let range = zoomRange(camera)
        let choices = [0.5, 1, 2, 5].map { CGFloat($0) }.filter { $0 >= range.lowerBound && $0 <= range.upperBound }
        DispatchQueue.main.async { self.zoomChoices = choices }
    }

    // MARK: Zoom, always in the numbers people see (0.5x, 1x, 5x)

    private func zoomScale(_ camera: AVCaptureDevice) -> CGFloat {
        let scale = camera.displayVideoZoomFactorMultiplier
        return scale > 0 ? scale : 1
    }

    private func zoomRange(_ camera: AVCaptureDevice) -> ClosedRange<CGFloat> {
        let scale = zoomScale(camera)
        let low = camera.minAvailableVideoZoomFactor * scale
        let high = min(camera.maxAvailableVideoZoomFactor * scale, 10)
        return low...max(low, high)
    }

    private func setZoomNow(_ value: CGFloat, animated: Bool) {
        guard let camera = device else { return }
        let range = zoomRange(camera)
        let wanted = min(max(value, range.lowerBound), range.upperBound) / zoomScale(camera)
        let factor = min(max(wanted, camera.minAvailableVideoZoomFactor), camera.maxAvailableVideoZoomFactor)
        do {
            try camera.lockForConfiguration()
            if animated {
                camera.ramp(toVideoZoomFactor: factor, withRate: 2)
            } else {
                camera.videoZoomFactor = factor
            }
            camera.unlockForConfiguration()
        } catch {
            // Another app holds the camera for a moment. The next zoom will work.
        }
    }

    func chooseZoom(_ value: CGFloat) {
        videoQueue.async { self.composer.userZoomed() }
        sessionQueue.async { self.setZoomNow(value, animated: true) }
    }

    func pinch(_ scale: CGFloat) {
        let start = pinchStart ?? zoom
        if pinchStart == nil {
            pinchStart = start
            videoQueue.async { self.composer.userZoomed() }
        }
        sessionQueue.async { self.setZoomNow(start * scale, animated: false) }
    }

    func pinchEnded() {
        pinchStart = nil
    }

    // MARK: Tap to choose a subject

    func pick(_ screenPoint: CGPoint) {
        videoQueue.async {
            self.analyzer.pick(self.holdNow.toUpright(screenPoint), orientation: self.imageOrientation(self.holdNow))
            self.composer.reset()
        }
        // The sensor lies on its side, so its x axis runs down the portrait screen.
        let sensorPoint = CGPoint(x: screenPoint.y, y: 1 - screenPoint.x)
        sessionQueue.async {
            guard let camera = self.device, (try? camera.lockForConfiguration()) != nil else { return }
            if camera.isFocusPointOfInterestSupported {
                camera.focusPointOfInterest = sensorPoint
                if camera.isFocusModeSupported(.continuousAutoFocus) { camera.focusMode = .continuousAutoFocus }
            }
            if camera.isExposurePointOfInterestSupported {
                camera.exposurePointOfInterest = sensorPoint
                if camera.isExposureModeSupported(.continuousAutoExposure) { camera.exposureMode = .continuousAutoExposure }
            }
            camera.unlockForConfiguration()
        }
    }

    func clearPick() {
        videoQueue.async {
            self.analyzer.clearPick()
            self.composer.reset()
        }
    }

    // MARK: Taking the photo

    func capture() {
        let now = CACurrentMediaTime()
        guard access == .granted, now - lastShot > 0.4 else { return }
        lastShot = now

        let angle: CGFloat
        switch hold {
        case .portrait: angle = 90
        case .landscapeLeft: angle = 0
        case .landscapeRight: angle = 180
        }

        sessionQueue.async {
            guard self.session.isRunning,
                  let connection = self.photoOutput.connection(with: .video),
                  connection.isActive else { return }
            if connection.isVideoRotationAngleSupported(angle) {
                connection.videoRotationAngle = angle
            }
            let settings: AVCapturePhotoSettings
            if self.photoOutput.availablePhotoCodecTypes.contains(.hevc) {
                settings = AVCapturePhotoSettings(format: [AVVideoCodecKey: AVVideoCodecType.hevc])
            } else {
                settings = AVCapturePhotoSettings()
            }
            settings.maxPhotoDimensions = self.photoOutput.maxPhotoDimensions
            self.photoOutput.capturePhoto(with: settings, delegate: self)
        }
    }

    private func save(_ data: Data) {
        PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
            guard status == .authorized || status == .limited else {
                self.tell("Not saved. Allow Photos access in Settings.")
                return
            }
            PHPhotoLibrary.shared().performChanges({
                PHAssetCreationRequest.forAsset().addResource(with: .photo, data: data, options: nil)
            }, completionHandler: { saved, _ in
                self.tell(saved ? "Saved to Photos" : "Couldn't save that photo")
            })
        }
    }

    private func tell(_ text: String) {
        DispatchQueue.main.async {
            self.notice = text
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
                if self.notice == text { self.notice = nil }
            }
        }
    }

    private func imageOrientation(_ hold: Hold) -> CGImagePropertyOrientation {
        switch hold {
        case .portrait: return .up
        case .landscapeLeft: return .left
        case .landscapeRight: return .right
        }
    }
}

// MARK: - Live frames

extension CameraModel: AVCaptureVideoDataOutputSampleBufferDelegate {
    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer,
                       from connection: AVCaptureConnection) {
        let now = CACurrentMediaTime()
        guard now - lastRun > 0.08,
              let buffer = CMSampleBufferGetImageBuffer(sampleBuffer),
              let camera = device else { return }
        lastRun = now

        var input = ComposerInput()
        var turnNow = 0.0
        if let reading = motion.deviceMotion {
            let g = reading.gravity
            turnNow = atan2(-g.x, -g.y) * 180 / .pi
            input.tiltReliable = hypot(g.x, g.y) > 0.4
            if input.tiltReliable {
                let next = Hold.from(turn: turnNow, previous: holdNow)
                if next != holdNow {
                    holdNow = next
                    composer.reset()
                }
            }
            input.tilt = turnNow - holdNow.degrees
            let r = reading.rotationRate
            input.motion = (r.x * r.x + r.y * r.y + r.z * r.z).squareRoot()
        }

        input.subject = analyzer.analyze(buffer, orientation: imageOrientation(holdNow))
        input.score = analyzer.score
        input.landscape = holdNow != .portrait
        let range = zoomRange(camera)
        input.zoom = camera.videoZoomFactor * zoomScale(camera)
        input.minZoom = range.lowerBound
        input.maxZoom = range.upperBound
        input.autoZoom = autoZoomNow
        input.time = now

        let result = composer.update(input)
        if let goal = result.zoomTo {
            sessionQueue.async { self.setZoomNow(goal, animated: true) }
        }

        let holdCopy = holdNow
        let place = result.target.map { holdCopy.toScreen($0) }
        let level = input.tiltReliable && abs(input.tilt) > 1.5 && abs(input.tilt) < 30
        let points = input.score.map { Int(($0 * 100).rounded()) }
        let zoomCopy = input.zoom
        let turnCopy = turnNow
        DispatchQueue.main.async {
            let becameReady = result.phase == .ready && self.guidance.phase != .ready
            self.guidance = result
            self.target = place
            self.hold = holdCopy
            self.turn = turnCopy
            self.showLevel = level
            self.score = points
            self.zoom = zoomCopy
            if becameReady && self.autoShoot && CACurrentMediaTime() - self.lastShot > 3 {
                self.capture()
            }
        }
    }
}

// MARK: - Finished photos

extension CameraModel: AVCapturePhotoCaptureDelegate {
    func photoOutput(_ output: AVCapturePhotoOutput, willCapturePhotoFor resolvedSettings: AVCaptureResolvedPhotoSettings) {
        DispatchQueue.main.async {
            self.blink = true
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) { self.blink = false }
        }
    }

    func photoOutput(_ output: AVCapturePhotoOutput, didFinishProcessingPhoto photo: AVCapturePhoto, error: Error?) {
        guard error == nil, let data = photo.fileDataRepresentation() else {
            tell("That shot didn't work. Try again.")
            return
        }
        if let image = UIImage(data: data) {
            let scale = 1400 / max(image.size.width, image.size.height)
            let small = image.preparingThumbnail(of: CGSize(width: image.size.width * scale,
                                                            height: image.size.height * scale))
            DispatchQueue.main.async { self.lastPhoto = small }
        }
        save(data)
    }
}
