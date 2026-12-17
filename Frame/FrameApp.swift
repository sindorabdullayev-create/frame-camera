import SwiftUI

@main
struct FrameApp: App {
    @AppStorage("welcomed") private var welcomed = false
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            Group {
                if welcomed {
                    ContentView(locked: false)
                        .statusBarHidden()
                        .persistentSystemOverlays(.hidden)
                } else {
                    Welcome { welcomed = true }
                }
            }
            .preferredColorScheme(.dark)
        }
        .onChange(of: scenePhase, initial: true) { _, phase in
            UIApplication.shared.isIdleTimerDisabled = phase == .active
        }
    }
}

/// Shown once. The camera button setting can only be changed by the person, so explain it here.
struct Welcome: View {
    let done: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            Spacer()
            Image(systemName: "viewfinder")
                .font(.system(size: 56, weight: .semibold))
                .foregroundStyle(Color(red: 0.80, green: 1.0, blue: 0.32))
                .accessibilityHidden(true)
            Text("Open Frame with your camera button")
                .font(.largeTitle.weight(.bold))
            Text("In Settings, go to Camera, then Camera Control, and choose Frame. From then on, pressing the camera button opens Frame with its hints.")
                .font(.title3)
                .foregroundStyle(.secondary)
            Text("No camera button on your iPhone? Add Find a shot to Control Center or your Lock Screen.")
                .foregroundStyle(.secondary)
            Spacer()
            Button(action: done) {
                Text("Open the camera")
                    .font(.headline)
                    .foregroundStyle(.black)
                    .frame(maxWidth: .infinity, minHeight: 54)
                    .background(Capsule().fill(Color(red: 0.80, green: 1.0, blue: 0.32)))
            }
        }
        .padding(28)
        .background(Color.black.ignoresSafeArea())
    }
}
