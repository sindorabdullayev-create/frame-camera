import SwiftUI
import WidgetKit

@main
struct FrameControls: WidgetBundle {
    var body: some Widget {
        FrameControl()
    }
}

/// The button people can add to Control Center, the Lock Screen or the Action button.
struct FrameControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "app.framecoach.open") {
            ControlWidgetButton(action: FrameCaptureIntent()) {
                Label("Find a shot", systemImage: "viewfinder")
            }
        }
        .displayName("Find a shot")
        .description("Opens the camera with live framing hints.")
    }
}
