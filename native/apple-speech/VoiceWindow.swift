import AppKit
import ApplicationServices

enum VoiceWindow {
  // AppKit measures from the bottom left. Accessibility uses the primary screen's top left.
  static func workArea(_ visible: CGRect, primaryTop: CGFloat) -> CGRect {
    CGRect(x: visible.minX, y: primaryTop - visible.maxY, width: visible.width, height: visible.height)
  }

  static func placement(size: CGSize, in area: CGRect) -> CGRect {
    let width = min(size.width, area.width)
    let height = min(size.height, area.height)
    return CGRect(x: (area.midX - width / 2).rounded(), y: (area.midY - height / 2).rounded(),
                  width: width, height: height)
  }

  private static func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success else { return nil }
    return value
  }

  private static func frame(_ window: AXUIElement) -> CGRect? {
    var point = CGPoint.zero
    var size = CGSize.zero
    guard let pos = attribute(window, kAXPositionAttribute), CFGetTypeID(pos) == AXValueGetTypeID(),
          let dimensions = attribute(window, kAXSizeAttribute), CFGetTypeID(dimensions) == AXValueGetTypeID(),
          AXValueGetValue(pos as! AXValue, .cgPoint, &point),
          AXValueGetValue(dimensions as! AXValue, .cgSize, &size),
          size.width > 0, size.height > 0 else { return nil }
    return CGRect(origin: point, size: size)
  }

  @MainActor
  static func move(appName: String, destination: String) -> String {
    guard AXIsProcessTrusted() else { return "Allow Accessibility" }
    func key(_ name: String) -> String {
      name.lowercased().filter { !$0.isWhitespace && $0 != "’" && $0 != "'" }
    }
    let name = key(appName)
    guard !name.isEmpty else { return "Name an app" }
    let matches = NSWorkspace.shared.runningApplications.filter {
      $0.activationPolicy == .regular && key($0.localizedName ?? "") == name
    }
    guard matches.count == 1, let app = matches.first else {
      return matches.isEmpty ? "App isn’t running" : "Multiple app instances"
    }
    guard !app.isHidden else { return "Show the app first" }
    let ax = AXUIElementCreateApplication(app.processIdentifier)
    AXUIElementSetMessagingTimeout(ax, 1)
    guard let raw = attribute(ax, kAXMainWindowAttribute), CFGetTypeID(raw) == AXUIElementGetTypeID()
    else { return "No main window" }
    let window = raw as! AXUIElement
    if attribute(window, kAXMinimizedAttribute) as? Bool == true { return "Unminimize first" }
    if attribute(window, "AXFullScreen") as? Bool == true { return "Exit full screen first" }
    guard let original = frame(window) else { return "Can’t read window" }
    let screens = NSScreen.screens
    guard let primary = screens.first else { return "No display" }
    let top = primary.frame.maxY
    let center = CGPoint(x: original.midX, y: original.midY)
    let pointer = NSEvent.mouseLocation
    let candidates = screens.filter { screen in
      switch destination {
      case "current": return screen.frame.contains(pointer)
      case "other": return !workArea(screen.frame, primaryTop: top).contains(center)
      case "main": return screen == primary
      case "builtin", "external":
        guard let id = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber
        else { return false }
        return (CGDisplayIsBuiltin(id.uint32Value) != 0) == (destination == "builtin")
      default: return false
      }
    }
    guard candidates.count == 1, let target = candidates.first else {
      return candidates.isEmpty ? "Display unavailable" : "Say “this screen”"
    }
    let area = workArea(target.visibleFrame, primaryTop: top)
    if area.contains(center) { return "Already on display" }
    let goal = placement(size: original.size, in: area)
    var point = goal.origin
    guard let position = AXValueCreate(.cgPoint, &point),
          AXUIElementSetAttributeValue(window, kAXPositionAttribute as CFString, position) == .success
    else { return "Can’t move window" }
    if goal.size != original.size {
      var size = goal.size
      if let dimensions = AXValueCreate(.cgSize, &size) {
        AXUIElementSetAttributeValue(window, kAXSizeAttribute as CFString, dimensions)
        AXUIElementSetAttributeValue(window, kAXPositionAttribute as CFString, position)
      }
    }
    guard let moved = frame(window), area.contains(CGPoint(x: moved.midX, y: moved.midY))
    else { return "Move unconfirmed" }
    return "Window moved"
  }
}
