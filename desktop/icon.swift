import Cocoa
let a = CommandLine.arguments
let mark = NSImage(contentsOfFile: a[1])!
for (n, px) in [("16x16", 16), ("16x16@2x", 32), ("32x32", 32), ("32x32@2x", 64), ("128x128", 128), ("128x128@2x", 256), ("256x256", 256), ("256x256@2x", 512), ("512x512", 512), ("512x512@2x", 1024)] {
  let r = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: r)
  let s = CGFloat(px), box = NSRect(x: s * 0.098, y: s * 0.098, width: s * 0.804, height: s * 0.804) // Apple's icon margin
  NSBezierPath(roundedRect: box, xRadius: s * 0.18, yRadius: s * 0.18).addClip()
  mark.draw(in: box)
  try! r.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: a[2] + "/icon_\(n).png"))
}
