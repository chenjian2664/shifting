/*
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
// swiftformat:options --ifdef no-indent
#if canImport(CloudKit)
import CryptoKit
import Foundation

public extension AlertContent {
  /// Where the proof goes that this phone's notification service left the content.
  static let proofKey = "shiftingAlertProof"

  /// What the notification service leaves in a notification whose answer goes to this Mac: the content, with its proof.
  func userInfo(for macID: UUID, keys: AlertKeys) -> [String: String] {
    guard let encoded = try? JSONEncoder().encode(self) else { return [:] }
    var left = [Self.userInfoKey: encoded.base64EncodedString()]
    if let secret = keys.secret {
      let proof = HMAC<SHA256>.authenticationCode(for: Self.signed(encoded, for: macID), using: SymmetricKey(data: secret))
      left[Self.proofKey] = Data(proof).base64EncodedString()
    }
    return left
  }

  /// A notification's content as this phone left it there, for an answer to this Mac. Nil for content a push brought by itself: a server
  /// someone broke into can write that, with any words on a button.
  static func proven(in userInfo: [AnyHashable: Any], for macID: UUID, keys: AlertKeys?) -> AlertContent? {
    guard let secret = keys?.secret, let encoded = data(userInfo[userInfoKey]), let proof = data(userInfo[proofKey]),
          HMAC<SHA256>.isValidAuthenticationCode(proof, authenticating: signed(encoded, for: macID), using: SymmetricKey(data: secret)) else { return nil }
    return try? JSONDecoder().decode(AlertContent.self, from: encoded)
  }

  private static func signed(_ encoded: Data, for macID: UUID) -> Data {
    Data(macID.uuidString.utf8) + encoded
  }

  private static func data(_ value: Any?) -> Data? {
    (value as? String).flatMap { Data(base64Encoded: $0) }
  }
}

/// The keys live in the app group, which the notification extensions read too.
public extension AlertKeys {
  static var file: URL? {
    FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup)?.appending(path: "alert-keys.json")
  }

  func save() throws {
    guard let file = Self.file else { return }
    try JSONEncoder().encode(keepingSecret(of: Self.load())).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
  }

  /// With the secret there was, so an answer in a notification that shows already still counts, or a new one.
  internal func keepingSecret(of saved: AlertKeys?) -> AlertKeys {
    var keys = self
    keys.secret = saved?.secret ?? SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) }
    return keys
  }

  /// Nil before the phone's first unlock, or with nothing paired.
  static func load() -> AlertKeys? {
    guard let file, let data = try? Data(contentsOf: file) else { return nil }
    return try? JSONDecoder().decode(AlertKeys.self, from: data)
  }

  static func remove() {
    if let file {
      try? FileManager.default.removeItem(at: file)
    }
  }
}

public extension CloudKitConnection {
  /// A Mac's current signed status, checked against the Mac's key: what an alert's content and the clearing of handled alerts read.
  func macStatus(macID: UUID, keys: AlertKeys, now: Int64) async -> MacSnapshot? {
    guard let mac = keys.macs.first(where: { $0.id == macID }), let identity = try? DevicePublicIdentity(id: mac.id, publicKey: mac.publicKey),
          let document = try? await document(for: CloudDocument.key(.macSnapshot, id: macID), macID: macID, accountScope: keys.accountScope)
    else { return nil }
    return try? SignedPayload.decode(document.payload).verifiedSnapshot(mac: identity, accountScope: keys.accountScope, now: now)
  }
}
#endif
