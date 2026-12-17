import ExtensionKit
import LockedCameraCapture
import SwiftUI

/// The same camera, opened while the phone is locked. Photos go straight to the library.
@main
struct FrameLock: LockedCameraCaptureExtension {
    var body: some LockedCameraCaptureExtensionScene {
        LockedCameraCaptureUIScene { _ in
            ContentView(locked: true)
                .preferredColorScheme(.dark)
        }
    }
}
