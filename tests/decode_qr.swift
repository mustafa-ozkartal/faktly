// Decodes QR codes in PNG files with Core Image and prints JSON lines.
import Foundation
import CoreImage

let detector = CIDetector(ofType: CIDetectorTypeQRCode, context: nil,
                          options: [CIDetectorAccuracy: CIDetectorAccuracyHigh])!
for path in CommandLine.arguments.dropFirst() {
    guard let image = CIImage(contentsOf: URL(fileURLWithPath: path)) else {
        print("{\"file\":\"\(path)\",\"error\":\"unreadable\"}"); continue
    }
    let texts = detector.features(in: image).compactMap { ($0 as? CIQRCodeFeature)?.messageString }
    let obj: [String: Any] = ["file": path, "texts": texts]
    let json = try! JSONSerialization.data(withJSONObject: obj)
    print(String(data: json, encoding: .utf8)!)
}
