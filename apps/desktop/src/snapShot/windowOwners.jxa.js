ObjC.import("CoreGraphics");
// oxlint-disable-next-line no-unused-vars -- osascript calls run as the script entry point.
function run() {
  const list = $.CGWindowListCopyWindowInfo(
    $.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements,
    $.kCGNullWindowID,
  );
  $.CFMakeCollectable(list);
  const owners = {};
  for (let i = 0; i < $.CFArrayGetCount(list); i++) {
    const w = ObjC.castRefToObject($.CFArrayGetValueAtIndex(list, i));
    owners[w.objectForKey("kCGWindowNumber").js] = w.objectForKey("kCGWindowOwnerPID").js;
  }
  return JSON.stringify(owners);
}
