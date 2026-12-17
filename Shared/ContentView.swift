import SwiftUI

private let ready = Color(red: 0.80, green: 1.0, blue: 0.32)

struct ContentView: View {
    /// True when opened from a locked phone.
    let locked: Bool

    @StateObject private var model = CameraModel()
    @Environment(\.scenePhase) private var scenePhase
    @State private var showPhoto = false

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            switch model.access {
            case .denied:
                Blocked(title: "Frame needs the camera",
                        detail: "Turn on Camera for Frame in Settings, then come back.",
                        showSettings: !locked)
            case .noCamera:
                Blocked(title: "No camera here",
                        detail: "Frame needs a real iPhone. The simulator has no camera.",
                        showSettings: false)
            default:
                camera
            }
        }
        .onAppear { model.start(locked: locked) }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { model.start(locked: locked) }
            if phase == .background { model.stop() }
        }
        .sensoryFeedback(trigger: model.guidance.phase) { _, new in
            if new == .ready { return .success }
            if new == .zooming { return .impact }
            return nil
        }
        .sheet(isPresented: $showPhoto) {
            if let photo = model.lastPhoto {
                Image(uiImage: photo)
                    .resizable()
                    .scaledToFit()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Color.black)
                    .presentationDragIndicator(.visible)
            }
        }
    }

    private var camera: some View {
        VStack(spacing: 0) {
            topBar
            Viewfinder(model: model)
                .aspectRatio(3.0 / 4.0, contentMode: .fit)
            Spacer(minLength: 12)
            zoomBar
            Spacer(minLength: 12)
            bottomBar
        }
        .padding(.bottom, 12)
    }

    private var topBar: some View {
        HStack {
            Toggle(isOn: $model.autoZoom) {
                Label("Auto zoom", systemImage: "plus.magnifyingglass")
            }
            Spacer()
            if let score = model.score {
                Text("View \(score)")
                    .monospacedDigit()
                    .foregroundStyle(.white.opacity(0.8))
                    .accessibilityLabel("View score \(score) out of 100")
            }
            Spacer()
            Toggle(isOn: $model.autoShoot) {
                Label("Auto shoot", systemImage: "camera.shutter.button")
            }
        }
        .toggleStyle(PillToggle())
        .font(.subheadline.weight(.medium))
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
    }

    private var zoomBar: some View {
        HStack(spacing: 8) {
            ForEach(model.zoomChoices, id: \.self) { choice in
                let on = choice == currentChoice
                Button {
                    model.chooseZoom(choice)
                } label: {
                    Text(zoomLabel(on ? model.zoom : choice) + (on ? "x" : ""))
                        .font(.footnote.weight(.semibold))
                        .monospacedDigit()
                        .foregroundStyle(on ? Color.black : Color.white)
                        .frame(width: 44, height: 44)
                        .background(Circle().fill(on ? Color.white : Color.white.opacity(0.14)))
                }
                .accessibilityLabel("Zoom \(zoomLabel(choice)) times")
            }
        }
    }

    private var currentChoice: CGFloat {
        model.zoomChoices.last(where: { $0 <= model.zoom + 0.02 }) ?? model.zoomChoices.first ?? 1
    }

    private func zoomLabel(_ value: CGFloat) -> String {
        let rounded = (Double(value) * 10).rounded() / 10
        return rounded == rounded.rounded() ? String(Int(rounded)) : String(format: "%.1f", rounded)
    }

    private var bottomBar: some View {
        let isReady = model.guidance.phase == .ready
        return HStack {
            Button {
                showPhoto = model.lastPhoto != nil
            } label: {
                Group {
                    if let photo = model.lastPhoto {
                        Image(uiImage: photo).resizable().scaledToFill()
                    } else {
                        Color.white.opacity(0.12)
                    }
                }
                .frame(width: 52, height: 52)
                .clipShape(RoundedRectangle(cornerRadius: 10))
            }
            .disabled(model.lastPhoto == nil)
            .accessibilityLabel("Last photo")

            Spacer()

            Button {
                model.capture()
            } label: {
                ZStack {
                    Circle().strokeBorder(isReady ? ready : Color.white, lineWidth: 4)
                        .frame(width: 78, height: 78)
                    Circle().fill(isReady ? ready : Color.white)
                        .frame(width: 64, height: 64)
                }
                .scaleEffect(isReady ? 1.08 : 1)
                .animation(.spring(duration: 0.3), value: isReady)
            }
            .accessibilityLabel("Take photo")

            Spacer()

            Button {
                model.clearPick()
            } label: {
                Image(systemName: "arrow.counterclockwise")
                    .font(.title3)
                    .foregroundStyle(.white)
                    .frame(width: 52, height: 52)
                    .background(Circle().fill(Color.white.opacity(0.12)))
            }
            .accessibilityLabel("Find a new subject")
        }
        .padding(.horizontal, 28)
    }
}

// MARK: - The picture and the guide drawn on it

struct Viewfinder: View {
    @ObservedObject var model: CameraModel

    var body: some View {
        GeometryReader { space in
            let size = space.size
            ZStack {
                PreviewView(session: model.session) { model.capture() }
                    .allowsHitTesting(false)

                guide(size)

                if model.showLevel {
                    Rectangle()
                        .fill(Color.white)
                        .frame(width: 90, height: 2)
                        .rotationEffect(.degrees(model.turn))
                        .position(x: size.width / 2, y: size.height / 2)
                        .shadow(color: .black.opacity(0.5), radius: 2)
                }

                hint
                    .rotationEffect(.degrees(model.hold.degrees))
                    .position(hintPlace(size))

                if model.blink {
                    Color.black
                }
            }
            .frame(width: size.width, height: size.height)
            .clipped()
            .contentShape(Rectangle())
            .onTapGesture { point in
                model.pick(CGPoint(x: point.x / size.width, y: point.y / size.height))
            }
            .gesture(
                MagnifyGesture()
                    .onChanged { model.pinch($0.magnification) }
                    .onEnded { _ in model.pinchEnded() }
            )
        }
    }

    @ViewBuilder
    private func guide(_ size: CGSize) -> some View {
        let phase = model.guidance.phase
        if let target = model.target {
            let width = target.width * size.width
            let height = target.height * size.height
            let locked = phase == .ready || phase == .zooming

            // What the camera points at now
            if !locked {
                Brackets()
                    .stroke(Color.white.opacity(0.45), style: StrokeStyle(lineWidth: 2, lineCap: .round))
                    .frame(width: width, height: height)
                    .position(x: size.width / 2, y: size.height / 2)
                Circle()
                    .fill(Color.white.opacity(0.6))
                    .frame(width: 8, height: 8)
                    .position(x: size.width / 2, y: size.height / 2)
            }

            // Where it should point
            ZStack {
                Brackets()
                    .stroke(locked ? ready : Color.white,
                            style: StrokeStyle(lineWidth: locked ? 5 : 4, lineCap: .round, lineJoin: .round))
                if !locked {
                    Circle()
                        .strokeBorder(ready, lineWidth: 3)
                        .frame(width: 30, height: 30)
                }
            }
            .frame(width: width, height: height)
            .position(x: target.midX * size.width, y: target.midY * size.height)
            .shadow(color: .black.opacity(0.45), radius: 3)
            .animation(.interactiveSpring(response: 0.25, dampingFraction: 0.9), value: target)
            .allowsHitTesting(false)
        }
    }

    private var hint: some View {
        let isReady = model.guidance.phase == .ready
        return Label(model.notice ?? model.guidance.hint,
                     systemImage: model.notice == nil ? model.guidance.symbol : "photo")
            .font(.headline)
            .foregroundStyle(isReady ? Color.black : Color.white)
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .background(Capsule().fill(isReady ? ready : Color.black.opacity(0.6)))
            .fixedSize()
            .allowsHitTesting(false)
    }

    /// Always at the top of the picture, whichever way the phone is held.
    private func hintPlace(_ size: CGSize) -> CGPoint {
        switch model.hold {
        case .portrait: return CGPoint(x: size.width / 2, y: 40)
        case .landscapeLeft: return CGPoint(x: size.width - 40, y: size.height / 2)
        case .landscapeRight: return CGPoint(x: 40, y: size.height / 2)
        }
    }
}

struct Brackets: Shape {
    func path(in r: CGRect) -> Path {
        let arm = min(r.width, r.height) * 0.16
        var p = Path()
        p.move(to: CGPoint(x: r.minX, y: r.minY + arm))
        p.addLine(to: CGPoint(x: r.minX, y: r.minY))
        p.addLine(to: CGPoint(x: r.minX + arm, y: r.minY))
        p.move(to: CGPoint(x: r.maxX - arm, y: r.minY))
        p.addLine(to: CGPoint(x: r.maxX, y: r.minY))
        p.addLine(to: CGPoint(x: r.maxX, y: r.minY + arm))
        p.move(to: CGPoint(x: r.maxX, y: r.maxY - arm))
        p.addLine(to: CGPoint(x: r.maxX, y: r.maxY))
        p.addLine(to: CGPoint(x: r.maxX - arm, y: r.maxY))
        p.move(to: CGPoint(x: r.minX + arm, y: r.maxY))
        p.addLine(to: CGPoint(x: r.minX, y: r.maxY))
        p.addLine(to: CGPoint(x: r.minX, y: r.maxY - arm))
        return p
    }
}

struct PillToggle: ToggleStyle {
    func makeBody(configuration: Configuration) -> some View {
        Button {
            configuration.isOn.toggle()
        } label: {
            configuration.label
                .foregroundStyle(configuration.isOn ? Color.black : Color.white)
                .padding(.horizontal, 12)
                .frame(minHeight: 44)
                .background(Capsule().fill(configuration.isOn ? Color.white : Color.white.opacity(0.14)))
        }
        .accessibilityAddTraits(configuration.isOn ? .isSelected : [])
    }
}

struct Blocked: View {
    let title: String
    let detail: String
    let showSettings: Bool
    @Environment(\.openURL) private var openURL

    var body: some View {
        VStack(spacing: 14) {
            Text(title).font(.title2.weight(.semibold))
            Text(detail).multilineTextAlignment(.center).foregroundStyle(.secondary)
            if showSettings {
                Button("Open Settings") {
                    if let url = URL(string: UIApplication.openSettingsURLString) {
                        openURL(url)
                    }
                }
                .buttonStyle(.borderedProminent)
            }
        }
        .padding(32)
    }
}
