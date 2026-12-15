// Regenerate the Finder backgrounds from the repository root on macOS.
// Finder supplies both draggable icons and their localized file labels.
import AppKit

let canvas = NSSize(width: 680, height: 470)

func color(_ value: Int, _ alpha: CGFloat = 1) -> NSColor {
    let component = { (shift: Int) in CGFloat((value >> shift) & 255) / 255 }
    return NSColor(srgbRed: component(16), green: component(8), blue: component(0), alpha: alpha)
}

func paint() {
    let bounds = NSRect(origin: .zero, size: canvas)
    NSGradient(colors: [color(0xe3efff), color(0xf7faff), color(0xf6f9ff), color(0xe4edff)])!
        .draw(in: bounds, angle: -30)

    // Keep targets aligned to the top edge with or without Finder's optional bars.
    let extra = canvas.height - 380
    NSGraphicsContext.current!.cgContext.translateBy(x: 0, y: extra)
    // The two groups of fine curves evoke the pages of an open notebook.
    for n in 0..<16 {
        let d = CGFloat(n) * 7
        for bottom in [false, true] {
            let p = NSBezierPath()
            p.move(to: NSPoint(x: -20, y: 224 + d))
            p.curve(to: NSPoint(x: 360 + d, y: bottom ? canvas.height + 35 : 397),
                    controlPoint1: NSPoint(x: 86 + d, y: 391 + d),
                    controlPoint2: NSPoint(x: 224 + d, y: 292 + d))
            if bottom {
                p.transform(using: AffineTransform(m11: -1, m12: 0, m21: 0, m22: -1,
                                                   tX: canvas.width, tY: 392))
            }
            color(0x578afa, 0.16).setStroke()
            p.lineWidth = 0.8
            p.stroke()
        }
    }
    let title = NSAttributedString(string: "Markdown Workspace", attributes: [
        .font: NSFont.systemFont(ofSize: 28, weight: .semibold),
        .foregroundColor: color(0x212f49), .kern: -0.65
    ])
    title.draw(at: NSPoint(x: (canvas.width - title.size().width) / 2, y: 301))
    for x: CGFloat in [166, 514] {
        let ring = NSBezierPath(ovalIn: NSRect(x: x - 82, y: 102, width: 164, height: 164))
        color(0xffffff, 0.58).setFill()
        ring.fill()
        color(0xffffff, 0.95).setStroke()
        ring.lineWidth = 1.5
        ring.stroke()
    }
    // The fading trail gives a directional cue without requiring Finder animation.
    for n in 0..<3 {
        color(0x347cf6, CGFloat(n + 1) / 4).setFill()
        NSBezierPath(ovalIn: NSRect(x: 278 + 16 * CGFloat(n), y: 180, width: 8, height: 8)).fill()
    }
    let arrow = NSBezierPath()
    arrow.move(to: NSPoint(x: 330, y: 184))
    arrow.line(to: NSPoint(x: 394, y: 184))
    arrow.move(to: NSPoint(x: 374, y: 205))
    arrow.line(to: NSPoint(x: 395, y: 184))
    arrow.line(to: NSPoint(x: 374, y: 163))
    arrow.lineWidth = 8
    arrow.lineCapStyle = .round
    arrow.lineJoinStyle = .round
    color(0x2674ee).setStroke()
    arrow.stroke()
}

for scale in [1, 2] {
    let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(canvas.width) * scale,
        pixelsHigh: Int(canvas.height) * scale, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true,
        isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    bitmap.size = canvas
    let context = NSGraphicsContext(bitmapImageRep: bitmap)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = context
    paint()
    context.flushGraphics()
    NSGraphicsContext.restoreGraphicsState()
    let suffix = scale == 1 ? "" : "@2x"
    let target = URL(fileURLWithPath: "src-tauri/dmg/workspace\(suffix).png")
    try bitmap.representation(using: .png, properties: [:])!.write(to: target, options: .atomic)
}
