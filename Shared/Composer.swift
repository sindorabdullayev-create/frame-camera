import Foundation
import CoreGraphics

// The composition brain. No camera code in here, only geometry and timing.
// All rects are 0...1 with the origin at the top left of the upright picture.

enum SubjectKind {
    case face, group, person, animal, object, picked
}

struct Subject {
    var rect: CGRect
    var kind: SubjectKind
}

enum Phase {
    case searching, aiming, zooming, ready
}

struct Guidance {
    var phase: Phase = .searching
    /// Where the suggested frame sits. Point the middle of the camera at its middle.
    var target: CGRect?
    var hint: String = "Point at something you like"
    var symbol: String = "viewfinder"
    /// Set once, when the camera should start zooming.
    var zoomTo: CGFloat?
}

struct ComposerInput {
    var subject: Subject?
    var landscape = false
    var tilt: Double = 0            // degrees, positive = phone turned anticlockwise
    var tiltReliable = false        // false when the phone points at the floor or sky
    var zoom: CGFloat = 1           // as shown to the person: 0.5x, 1x, 5x
    var minZoom: CGFloat = 0.5
    var maxZoom: CGFloat = 10
    var score: Double?              // 0...1, how good the view looks
    var motion: Double = 0          // rotation speed, radians per second
    var autoZoom = true
    var time: TimeInterval = 0
}

struct Composer {
    private var phase: Phase = .searching
    private var box: CGRect?
    private var kind: SubjectKind = .object
    private var lastSeen: TimeInterval = -10
    private var anchor: CGPoint?

    private var goodSince: TimeInterval?
    private var zoomGoal: CGFloat?
    private var zoomDeadline: TimeInterval = 0
    private var lastZoomEnd: TimeInterval = -10
    private var zoomSettled = false
    private var zoomBefore: CGFloat?

    private var smoothScore: Double?
    private var bestScore: Double = 0

    /// The person pinched or tapped a zoom level, so leave the zoom alone.
    mutating func userZoomed() {
        zoomSettled = true
        zoomBefore = nil
        zoomGoal = nil
        if phase == .zooming { phase = .aiming }
    }

    /// Forget everything, for example after the person picks a new subject.
    mutating func reset() {
        self = Composer()
    }

    mutating func update(_ input: ComposerInput) -> Guidance {
        trackSubject(input)
        if let box {
            return composeSubject(box, input)
        }
        return composeScene(input)
    }

    // MARK: Subject

    private mutating func trackSubject(_ input: ComposerInput) {
        guard let subject = input.subject else {
            if input.time - lastSeen > 0.7, box != nil {
                box = nil
                anchor = nil
                goodSince = nil
                zoomGoal = nil
                zoomSettled = false
                phase = .searching
            }
            return
        }

        lastSeen = input.time
        let zooming = phase == .zooming
        if let old = box {
            let jump = hypot(old.midX - subject.rect.midX, old.midY - subject.rect.midY)
            if jump < (zooming ? 0.5 : 0.25) {
                box = blend(old, subject.rect, zooming ? 0.8 : 0.45)
            } else {
                box = subject.rect
                anchor = nil
                goodSince = nil
                if input.time - lastZoomEnd > 2 { zoomSettled = false }
            }
        } else {
            box = subject.rect
            goodSince = nil
        }
        kind = subject.kind
    }

    private mutating func composeSubject(_ box: CGRect, _ input: ComposerInput) -> Guidance {
        // 1. A zoom is running: wait for it to finish.
        if phase == .zooming, let goal = zoomGoal {
            let arrived = abs(input.zoom / goal - 1) < 0.04
            if !arrived && input.time < zoomDeadline {
                return Guidance(phase: .zooming, target: frameRect(CGPoint(x: 0.5, y: 0.5), 1),
                                hint: "Hold it there", symbol: "plus.magnifyingglass")
            }
            zoomGoal = nil
            zoomSettled = true
            lastZoomEnd = input.time
            goodSince = nil
            phase = .aiming
        }

        // 2. How much closer should the picture be?
        let ratio = wantedSize(input.landscape) / max(currentSize(box), 0.01)
        var zoom: CGFloat = 1
        let closeEnough = zoomSettled ? (0.45...2.2).contains(ratio) : (0.77...1.35).contains(ratio)
        if input.autoZoom && !closeEnough {
            let low = input.minZoom / input.zoom
            let high = max(min(3, input.maxZoom / input.zoom), low)
            zoom = min(max(ratio, low), high)
            if abs(zoom - 1) < 0.08 { zoom = 1 }
        }
        let tooClose = ratio < 0.7 && zoom > 0.9

        // 3. Where should the subject sit, and how far off are we now?
        let aim = chooseAnchor(box, zoom, input.landscape)
        let offX = box.midX - aim.x
        let offY = box.midY - aim.y
        let off = hypot(offX, offY)
        let limit: CGFloat = phase == .ready ? 0.12 : 0.07 / max(zoom, 1).squareRoot()
        let target = frameRect(CGPoint(x: 0.5 + offX, y: 0.5 + offY), zoom)

        if off > limit {
            phase = .aiming
            goodSince = nil
            let step = direction(offX, offY)
            return Guidance(phase: .aiming, target: target, hint: step.0, symbol: step.1)
        }

        // 4. On target. Straighten, zoom, then shoot.
        if let fix = straighten(input) {
            phase = .aiming
            goodSince = nil
            return Guidance(phase: .aiming, target: target, hint: fix.0, symbol: fix.1)
        }

        let since = goodSince ?? input.time
        goodSince = since
        let held = input.time - since

        if zoom != 1 {
            guard held > 0.25 else {
                phase = .aiming
                return Guidance(phase: .aiming, target: target, hint: "Hold it there", symbol: "scope")
            }
            let goal = input.zoom * zoom
            if zoomBefore == nil { zoomBefore = input.zoom }
            zoomGoal = goal
            zoomDeadline = input.time + 2.5
            phase = .zooming
            return Guidance(phase: .zooming, target: frameRect(CGPoint(x: 0.5, y: 0.5), 1),
                            hint: "Hold it there", symbol: "plus.magnifyingglass", zoomTo: goal)
        }

        if tooClose && held < 2 {
            phase = .aiming
            return Guidance(phase: .aiming, target: target, hint: "Step back a little",
                            symbol: "arrow.down.backward.and.arrow.up.forward")
        }

        if phase == .ready || (held > 0.3 && input.motion < 0.35) {
            phase = .ready
            return Guidance(phase: .ready, target: frameRect(CGPoint(x: 0.5, y: 0.5), 1),
                            hint: "Take the shot", symbol: "checkmark")
        }
        phase = .aiming
        return Guidance(phase: .aiming, target: target, hint: "Hold still", symbol: "hand.raised")
    }

    // MARK: Views with no clear subject

    private mutating func composeScene(_ input: ComposerInput) -> Guidance {
        // Go back out if we zoomed in on something that has since left the picture.
        if let before = zoomBefore, input.time - lastSeen > 2 {
            zoomBefore = nil
            if input.autoZoom && abs(before / input.zoom - 1) > 0.1 {
                return Guidance(hint: "Looking for a view", zoomTo: before)
            }
        }

        if let fix = straighten(input) {
            phase = .searching
            goodSince = nil
            return Guidance(phase: .searching, hint: fix.0, symbol: fix.1)
        }

        if let score = input.score {
            let now = smoothScore.map { $0 + (score - $0) * 0.15 } ?? score
            smoothScore = now
            bestScore = max(bestScore - 0.002, now)      // an old best slowly fades

            if now < bestScore - 0.10 {
                phase = .searching
                goodSince = nil
                return Guidance(hint: "Go back, that was better", symbol: "arrow.uturn.backward")
            }
            let enough = phase == .ready ? 0.56 : 0.60
            if now < enough {
                phase = .searching
                goodSince = nil
                return Guidance(hint: "Move slowly, looking for a view", symbol: "viewfinder")
            }
        }

        let calm = input.motion < (phase == .ready ? 0.6 : 0.3)
        guard calm else {
            phase = .searching
            goodSince = nil
            return Guidance(hint: "Looks good, hold still", symbol: "hand.raised")
        }
        let since = goodSince ?? input.time
        goodSince = since
        if input.time - since > 0.7 {
            phase = .ready
            return Guidance(phase: .ready, target: frameRect(CGPoint(x: 0.5, y: 0.5), 1),
                            hint: "Take the shot", symbol: "checkmark")
        }
        phase = .searching
        return Guidance(hint: "Looks good, hold still", symbol: "hand.raised")
    }

    // MARK: Rules of composition

    private func wantedSize(_ landscape: Bool) -> CGFloat {
        switch kind {
        case .face: return landscape ? 0.28 : 0.20
        case .group: return 0.55
        case .person: return 0.68
        case .animal, .object, .picked: return 0.50
        }
    }

    private func currentSize(_ box: CGRect) -> CGFloat {
        switch kind {
        case .face, .person: return box.height
        case .group: return box.width
        case .animal, .object, .picked: return max(box.width, box.height)
        }
    }

    /// Picks the nearest classic position (thirds or centre) that keeps the subject in the picture.
    /// Positions are for the final, zoomed picture; the result is where the subject should sit now.
    private mutating func chooseAnchor(_ box: CGRect, _ zoom: CGFloat, _ landscape: Bool) -> CGPoint {
        let third: CGFloat = 1.0 / 3.0
        var places: [CGPoint]
        switch kind {
        case .face:
            places = [third, 0.5, 2 * third].map { CGPoint(x: $0, y: landscape ? 0.42 : 0.38) }
        case .group:
            places = [CGPoint(x: 0.5, y: 0.42)]
        case .person:
            places = [third, 0.5, 2 * third].map { CGPoint(x: $0, y: 0.53) }
        case .animal:
            places = [third, 0.5, 2 * third].map { CGPoint(x: $0, y: 0.55) }
        case .object, .picked:
            places = [CGPoint(x: 0.5, y: 0.5),
                      CGPoint(x: third, y: third), CGPoint(x: 2 * third, y: third),
                      CGPoint(x: third, y: 2 * third), CGPoint(x: 2 * third, y: 2 * third)]
        }

        let halfW = box.width * zoom / 2
        let halfH = box.height * zoom / 2
        let fitting = places.filter {
            $0.x - halfW > 0.04 && $0.x + halfW < 0.96 && $0.y - halfH > 0.02 && $0.y + halfH < 0.98
        }
        places = fitting.isEmpty ? [CGPoint(x: 0.5, y: 0.5)] : fitting

        func aim(_ place: CGPoint) -> CGPoint {
            CGPoint(x: 0.5 + (place.x - 0.5) / zoom, y: 0.5 + (place.y - 0.5) / zoom)
        }
        func distance(_ place: CGPoint) -> CGFloat {
            let a = aim(place)
            return hypot(box.midX - a.x, box.midY - a.y)
        }

        var best = places[0]
        for place in places where distance(place) < distance(best) { best = place }
        // Stay with the earlier choice unless another one is clearly nearer.
        if let old = anchor, places.contains(old), distance(old) < distance(best) + 0.07 { best = old }
        anchor = best
        return aim(best)
    }

    /// The outline of the suggested picture inside the current one.
    private func frameRect(_ middle: CGPoint, _ zoom: CGFloat) -> CGRect {
        let size = min(1 / zoom, 0.86)
        let x = min(max(middle.x, 0.1), 0.9)
        let y = min(max(middle.y, 0.1), 0.9)
        return CGRect(x: x - size / 2, y: y - size / 2, width: size, height: size)
    }

    private func direction(_ x: CGFloat, _ y: CGFloat) -> (String, String) {
        if abs(x) > abs(y) {
            return x > 0 ? ("Move right", "arrow.right") : ("Move left", "arrow.left")
        }
        return y > 0 ? ("Aim lower", "arrow.down") : ("Aim higher", "arrow.up")
    }

    private func straighten(_ input: ComposerInput) -> (String, String)? {
        guard input.tiltReliable, abs(input.tilt) > (phase == .ready ? 4 : 2.5) else { return nil }
        return input.tilt > 0 ? ("Straighten up", "rotate.right") : ("Straighten up", "rotate.left")
    }

    private func blend(_ a: CGRect, _ b: CGRect, _ t: CGFloat) -> CGRect {
        CGRect(x: a.minX + (b.minX - a.minX) * t,
               y: a.minY + (b.minY - a.minY) * t,
               width: a.width + (b.width - a.width) * t,
               height: a.height + (b.height - a.height) * t)
    }
}

// MARK: - Which way up the phone is

enum Hold {
    case portrait, landscapeLeft, landscapeRight    // landscapeLeft = phone turned anticlockwise

    /// How far labels turn (clockwise) to read upright.
    var degrees: Double {
        switch self {
        case .portrait: return 0
        case .landscapeLeft: return 90
        case .landscapeRight: return -90
        }
    }

    /// From the upright picture to the portrait screen.
    func toScreen(_ r: CGRect) -> CGRect {
        switch self {
        case .portrait:
            return r
        case .landscapeLeft:
            return CGRect(x: 1 - r.maxY, y: r.minX, width: r.height, height: r.width)
        case .landscapeRight:
            return CGRect(x: r.minY, y: 1 - r.maxX, width: r.height, height: r.width)
        }
    }

    /// From a point on the portrait screen to the upright picture.
    func toUpright(_ p: CGPoint) -> CGPoint {
        switch self {
        case .portrait: return p
        case .landscapeLeft: return CGPoint(x: p.y, y: 1 - p.x)
        case .landscapeRight: return CGPoint(x: 1 - p.y, y: p.x)
        }
    }

    /// Follows the turn of the phone, and keeps the old answer near the 45 degree corners.
    static func from(turn: Double, previous: Hold) -> Hold {
        switch turn {
        case -38...38: return .portrait
        case 52...128: return .landscapeLeft
        case -128 ... -52: return .landscapeRight
        default: return previous
        }
    }
}
