import AVFoundation
import AVKit
import SwiftUI

/// The live picture. Also listens to the Camera Control and volume buttons.
struct PreviewView: UIViewRepresentable {
    let session: AVCaptureSession
    let onHardwareShutter: () -> Void

    final class LayerView: UIView {
        override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }

        var previewLayer: AVCaptureVideoPreviewLayer {
            layer as! AVCaptureVideoPreviewLayer
        }

        override func layoutSubviews() {
            super.layoutSubviews()
            if let connection = previewLayer.connection, connection.isVideoRotationAngleSupported(90) {
                connection.videoRotationAngle = 90
            }
        }
    }

    func makeUIView(context: Context) -> LayerView {
        let view = LayerView()
        view.backgroundColor = .black
        view.previewLayer.session = session
        view.previewLayer.videoGravity = .resizeAspectFill
        let action = onHardwareShutter
        view.addInteraction(AVCaptureEventInteraction { event in
            if event.phase == .ended { action() }
        })
        return view
    }

    func updateUIView(_ view: LayerView, context: Context) {
        view.setNeedsLayout()
    }
}
