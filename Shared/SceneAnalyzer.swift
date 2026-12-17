import Vision
import CoreVideo
import ImageIO

/// Finds what the picture is about. Everything runs on the phone; nothing is uploaded.
/// Use it from one queue only.
final class SceneAnalyzer {
    private var tracker = VNSequenceRequestHandler()
    private var tracked: VNDetectedObjectObservation?
    private var trackedOrientation: CGImagePropertyOrientation = .up
    private var lastObject: CGRect?
    private var frameCount = 0
    private(set) var score: Double?

    /// Follow whatever is at this point (upright picture, origin top left).
    func pick(_ point: CGPoint, orientation: CGImagePropertyOrientation) {
        let size: CGFloat = 0.2
        let x = min(max(point.x - size / 2, 0), 1 - size)
        let y = min(max(point.y - size / 2, 0), 1 - size)
        tracker = VNSequenceRequestHandler()
        trackedOrientation = orientation
        tracked = VNDetectedObjectObservation(boundingBox: flip(CGRect(x: x, y: y, width: size, height: size)))
    }

    func clearPick() {
        tracked = nil
    }

    func analyze(_ buffer: CVPixelBuffer, orientation: CGImagePropertyOrientation) -> Subject? {
        frameCount += 1
        let handler = VNImageRequestHandler(cvPixelBuffer: buffer, orientation: orientation, options: [:])

        if frameCount % 4 == 0 {
            let beauty = VNCalculateImageAestheticsScoresRequest()
            try? handler.perform([beauty])
            if let result = beauty.results?.first {
                score = (Double(result.overallScore) + 1) / 2
            }
        }

        if let picked = follow(buffer, orientation) {
            return Subject(rect: picked, kind: .picked)
        }

        let faces = VNDetectFaceRectanglesRequest()
        let people = VNDetectHumanRectanglesRequest()
        people.upperBodyOnly = false
        let animals = VNRecognizeAnimalsRequest()
        try? handler.perform([faces, people, animals])

        let faceRects = (faces.results ?? []).map { flip($0.boundingBox) }.filter { $0.height > 0.03 }
        let peopleRects = (people.results ?? []).filter { $0.confidence > 0.5 }
            .map { flip($0.boundingBox) }.filter { $0.height > 0.12 }

        if let biggest = faceRects.max(by: { $0.height < $1.height }) {
            // People standing together count as one group; small faces far behind them don't.
            let together = faceRects.filter { $0.height > biggest.height * 0.45 }
            if together.count > 1 {
                return Subject(rect: together.reduce(biggest) { $0.union($1) }, kind: .group)
            }
            let middle = CGPoint(x: biggest.midX, y: biggest.midY)
            if biggest.height < 0.07, let body = peopleRects.first(where: { $0.contains(middle) }) {
                return Subject(rect: body, kind: .person)
            }
            return Subject(rect: biggest, kind: .face)
        }
        if let body = peopleRects.max(by: { $0.height < $1.height }) {
            return Subject(rect: body, kind: .person)
        }
        let animalRects = (animals.results ?? []).filter { $0.confidence > 0.5 }.map { flip($0.boundingBox) }
        if let animal = animalRects.max(by: { $0.width * $0.height < $1.width * $1.height }) {
            return Subject(rect: animal, kind: .animal)
        }
        return standout(handler).map { Subject(rect: $0, kind: .object) }
    }

    private func follow(_ buffer: CVPixelBuffer, _ orientation: CGImagePropertyOrientation) -> CGRect? {
        guard let current = tracked else { return nil }
        guard orientation == trackedOrientation else {
            tracked = nil
            return nil
        }
        let request = VNTrackObjectRequest(detectedObjectObservation: current)
        request.trackingLevel = .accurate
        try? tracker.perform([request], on: buffer, orientation: orientation)
        guard let next = request.results?.first as? VNDetectedObjectObservation, next.confidence > 0.3 else {
            tracked = nil
            return nil
        }
        tracked = next
        return flip(next.boundingBox)
    }

    /// The thing that stands out most, staying with the last one where possible.
    private func standout(_ handler: VNImageRequestHandler) -> CGRect? {
        let request = VNGenerateObjectnessBasedSaliencyImageRequest()
        try? handler.perform([request])
        let objects = (request.results?.first?.salientObjects ?? [])
            .filter { $0.confidence > 0.4 }
            .map { flip($0.boundingBox) }
            .filter { $0.width * $0.height > 0.008 && $0.width * $0.height < 0.6 }

        var choice = objects.max(by: { $0.width * $0.height < $1.width * $1.height })
        if let last = lastObject {
            let near = objects.filter { hypot($0.midX - last.midX, $0.midY - last.midY) < 0.2 }
            if let same = near.max(by: { $0.width * $0.height < $1.width * $1.height }) { choice = same }
        }
        lastObject = choice
        return choice
    }

    /// Vision measures from the bottom left; the rest of the app from the top left.
    private func flip(_ r: CGRect) -> CGRect {
        CGRect(x: r.minX, y: 1 - r.maxY, width: r.width, height: r.height)
    }
}
