# Frame

A free iPhone camera that shows you the best shot, zooms in, and tells you when to take it.
Everything runs on the phone.

## Open it like the camera

- Camera button (iPhone 16 and later): Settings > Camera > Camera Control > Frame.
- Any iPhone with iOS 18: add "Find a shot" to Control Center, the Lock Screen or the Action button.

## Safari version

`docs/` is a version that runs in the browser with nothing to install. GitHub Pages serves it.

## Build it without Xcode

Push to `main`. GitHub builds the app on its own Mac (see the Actions tab) and keeps `Frame.ipa`
there. The file is unsigned: it has to be signed with an Apple ID before an iPhone will open it.

## What is where

- `Frame/`: the app itself and the first-time screen.
- `Shared/`: the camera, scene detection, composition rules and screen. Start with `Composer.swift`.
- `Launch/`: the action the camera button runs.
- `FrameLock/`: the same camera on a locked phone.
- `FrameControls/`: the button for Control Center and the Lock Screen.
