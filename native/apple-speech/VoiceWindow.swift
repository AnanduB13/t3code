import AppKit
import ApplicationServices

enum VoiceWindow {
  // AppKit measures from the bottom left. Accessibility uses the primary screen's top left.
  static func workArea(_ visible: CGRect, primaryTop: CGFloat) -> CGRect {
    CGRect(x: visible.minX, y: primaryTop - visible.maxY, width: visible.width, height: visible.height)
  }

  static func placement(size: CGSize, in area: CGRect, layout: String = "keep") -> CGRect {
    switch layout {
    case "maximize": return area
    case "left", "right":
      let halves = area.divided(atDistance: floor(area.width / 2), from: .minXEdge)
      return layout == "left" ? halves.slice : halves.remainder
    case "top", "bottom":
      let halves = area.divided(atDistance: floor(area.height / 2), from: .minYEdge)
      return layout == "top" ? halves.slice : halves.remainder
    default: break
    }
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

  // Some localized display names (including WhatsApp) contain invisible direction marks.
  static func appKey(_ name: String) -> String {
    let visible = name.lowercased().unicodeScalars.filter {
      !$0.properties.isDefaultIgnorableCodePoint && !$0.properties.isWhitespace && $0 != "’" && $0 != "'"
    }
    return String(visible)
  }

  @MainActor
  static func move(appName: String, destination: String, layout: String, front: Bool) -> String {
    guard AXIsProcessTrusted() else { return "Allow Accessibility" }
    let name = appKey(appName)
    guard !name.isEmpty else { return "Name an app" }
    let matches = NSWorkspace.shared.runningApplications.filter { app in
      guard app.activationPolicy == .regular else { return false }
      let bundleName = app.bundleURL?.deletingPathExtension().lastPathComponent
      return [app.localizedName, bundleName].compactMap { $0 }.contains { appKey($0) == name }
    }
    guard matches.count == 1, let app = matches.first else {
      return matches.isEmpty ? "Not open · " + appName : "Multiple app instances"
    }
    if app.isHidden && front { app.unhide() }
    guard !app.isHidden || front else { return "Show the app first" }
    let ax = AXUIElementCreateApplication(app.processIdentifier)
    AXUIElementSetMessagingTimeout(ax, 1)
    let window: AXUIElement
    if let raw = attribute(ax, kAXMainWindowAttribute), CFGetTypeID(raw) == AXUIElementGetTypeID() {
      window = raw as! AXUIElement
    } else {
      // An inactive application can omit AXMainWindow. Never guess between windows.
      let windows = (attribute(ax, kAXWindowsAttribute) as? [AXUIElement] ?? []).filter {
        attribute($0, kAXSubroleAttribute) as? String == kAXStandardWindowSubrole
      }
      guard windows.count == 1, let only = windows.first else { return "No unique window" }
      window = only
    }
    return arrange(app, window, destination, layout, front)
  }

  // Remote actions bind to an already resolved window. Never substitute the app's main window.
  @MainActor
  static func selected(pid: pid_t, bounds: CGRect, destination: String, layout: String, front: Bool) -> String {
    guard AXIsProcessTrusted() else { return "Allow Accessibility" }
    guard let app = NSRunningApplication(processIdentifier: pid), !app.isHidden else { return "App unavailable" }
    let ax = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(ax, 1)
    let matches = (attribute(ax, kAXWindowsAttribute) as? [AXUIElement] ?? []).filter { candidate in
      guard let rect = frame(candidate) else { return false }
      return abs(rect.minX - bounds.minX) < 1 && abs(rect.minY - bounds.minY) < 1 &&
        abs(rect.width - bounds.width) < 1 && abs(rect.height - bounds.height) < 1
    }
    guard matches.count == 1, let only = matches.first else { return "Window changed or ambiguous" }
    return arrange(app, only, destination, layout, front)
  }

  @MainActor
  private static func raise(_ app: NSRunningApplication, _ window: AXUIElement) -> String {
    let ax = AXUIElementCreateApplication(app.processIdentifier)
    AXUIElementSetAttributeValue(ax, kAXFrontmostAttribute as CFString, kCFBooleanTrue)
    if !app.isActive { app.activate(options: []) }
    AXUIElementPerformAction(window, kAXRaiseAction as CFString)
    for _ in 0..<12 {
      if NSWorkspace.shared.frontmostApplication?.processIdentifier == app.processIdentifier,
         let focused = attribute(ax, kAXFocusedWindowAttribute), CFEqual(focused, window) {
        return "OK:In front"
      }
      RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.04))
    }
    return "Focus unconfirmed"
  }

  @MainActor
  private static func arrange(_ app: NSRunningApplication, _ window: AXUIElement,
                              _ destination: String, _ layout: String, _ front: Bool) -> String {
    let minimized = attribute(window, kAXMinimizedAttribute) as? Bool == true
    if layout == "minimize" {
      guard minimized || AXUIElementSetAttributeValue(window, kAXMinimizedAttribute as CFString, kCFBooleanTrue) == .success
      else { return "Can’t minimize" }
      return "OK:Minimized"
    }
    if minimized {
      guard front, AXUIElementSetAttributeValue(window, kAXMinimizedAttribute as CFString, kCFBooleanFalse) == .success
      else { return "Unminimize first" }
    }
    if destination == "same" && layout == "keep" && front { return raise(app, window) }
    if attribute(window, "AXFullScreen") as? Bool == true { return "Exit full screen first" }
    guard let original = frame(window) else { return "Can’t read window" }
    let screens = NSScreen.screens
    guard let primary = screens.first else { return "No display" }
    let top = primary.frame.maxY
    let center = CGPoint(x: original.midX, y: original.midY)
    let pointer = NSEvent.mouseLocation
    let candidates = screens.filter { screen in
      switch destination {
      case "same": return workArea(screen.frame, primaryTop: top).contains(center)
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
    if layout == "keep" && area.contains(center) {
      return front ? raise(app, window) : "OK:Already on display"
    }
    let goal = placement(size: original.size, in: area, layout: layout)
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
    let focus = front ? raise(app, window) : "OK:Window moved"
    if layout != "keep" && (abs(moved.minX - goal.minX) > 3 || abs(moved.minY - goal.minY) > 3 ||
        abs(moved.width - goal.width) > 3 || abs(moved.height - goal.height) > 3) {
      return "App limited layout"
    }
    return focus
  }
}
