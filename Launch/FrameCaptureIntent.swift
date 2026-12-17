import AppIntents

/// What the camera button, the Lock Screen and Control Center run.
/// This file is built into all three targets and must use nothing else from the app.
struct FrameCaptureIntent: CameraCaptureIntent {
    typealias AppContext = FrameLaunchSettings

    static let title: LocalizedStringResource = "Open Frame"

    @MainActor
    func perform() async throws -> some IntentResult {
        .result()       // Frame always opens on the camera, so there is nothing more to do
    }
}

/// Choices carried over to the Lock Screen camera, which can't read the app's own storage.
struct FrameLaunchSettings: Codable, Sendable {
    var autoZoom = true
    var autoShoot = false
}
