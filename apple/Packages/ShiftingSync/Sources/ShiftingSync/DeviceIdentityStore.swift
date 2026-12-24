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
#if canImport(Security)
import Foundation
import Security

public actor DeviceIdentityStore {
  private let role: DeviceRole
  private var cached: DeviceIdentity?
  /// It holds this store, which it saves through.
  private weak var keeper: MemoKeeper?

  public init(role: DeviceRole) {
    self.role = role
  }

  public func loadOrCreate() throws -> DeviceIdentity {
    if let cached {
      return cached
    }
    if let identity = try existingIdentity() {
      try retainPublicIdentity(identity)
      cached = identity
      return identity
    }
    let identity = DeviceIdentity()
    var addition = keychainQuery
    addition[kSecValueData as String] = try identity.storedData()
    addition[kSecAttrAccessible as String] = role == .mac
      ? kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly : kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    switch SecItemAdd(addition as CFDictionary, nil) {
    case errSecSuccess:
      try retainPublicIdentity(identity)
      cached = identity
      return identity
    case errSecDuplicateItem:
      // Another process may have won creation; do not rotate an already paired identity.
      guard let existing = try existingIdentity() else { throw PairingError.keychainUnavailable }
      try retainPublicIdentity(existing)
      cached = existing
      return existing
    default: throw PairingError.keychainUnavailable
    }
  }

  /// Background reads can identify this phone without loading or creating its signing key.
  public func loadPublicIdentity() throws -> DevicePublicIdentity? {
    var query = publicIdentityQuery
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var value: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &value)
    if status == errSecItemNotFound {
      return nil
    }
    guard status == errSecSuccess, let data = value as? Data else { throw PairingError.keychainUnavailable }
    let stored = try PairingCodec.decode(StoredPublicIdentity.self, from: data, maximumBytes: 1024)
    return try DevicePublicIdentity(id: stored.id, publicKey: stored.publicKey)
  }

  private func retainPublicIdentity(_ identity: DeviceIdentity) throws {
    guard role == .phone else { return }
    let phone = try identity.publicIdentity
    let data = try PairingCodec.encode(StoredPublicIdentity(id: phone.id, publicKey: phone.publicKey))
    var query = publicIdentityQuery
    query[kSecReturnData as String] = true
    var value: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &value)
    if status == errSecSuccess {
      if value as? Data == data {
        return
      }
      guard SecItemUpdate(publicIdentityQuery as CFDictionary, [kSecValueData as String: data] as CFDictionary) == errSecSuccess else {
        throw PairingError.keychainUnavailable
      }
    } else if status == errSecItemNotFound {
      var addition = publicIdentityQuery
      addition[kSecValueData as String] = data
      addition[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
      let added = SecItemAdd(addition as CFDictionary, nil)
      guard added == errSecSuccess || added == errSecDuplicateItem else { throw PairingError.keychainUnavailable }
    } else {
      throw PairingError.keychainUnavailable
    }
  }

  private struct StoredPublicIdentity: Codable {
    let id: UUID
    let publicKey: Data
  }

  /// This device's P-256 key-agreement keys for sealed envelopes, newest first: a new one each week, and the one before kept a week
  /// longer, so envelopes still on their way open. Readable after first unlock; a phone's are in its app group, so its notification
  /// service opens pushed alerts with them.
  public func sealingKeys(now: Date = .now) throws -> [SealingKeyPair] {
    let keys = try currentSealingKeys()
    guard let rotated = SealingKeyPair.rotated(keys, now: now) else { return keys }
    try write(SealingKeyPair.encode(rotated), to: sealingQuery)
    return rotated
  }

  /// The sealing keys as they are, never a new one: only the app makes keys, and tells its server.
  public func currentSealingKeys() throws -> [SealingKeyPair] {
    do {
      return try read(sealingQuery).map(SealingKeyPair.decode) ?? []
    } catch { throw PairingError.keychainUnavailable }
  }

  /// What this device knows of its person's memo. Readable after first unlock, as files go on their way while a phone is locked.
  public func memo() throws -> MemoKeeper {
    let memo = try keeper ?? MemoKeeper.load(read(memoQuery)) { try self.write($0, to: self.memoQuery) }
    keeper = memo
    return memo
  }

  private func read(_ item: [String: Any]) throws -> Data? {
    var query = item
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var value: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &value)
    if status == errSecItemNotFound {
      return nil
    }
    guard status == errSecSuccess, let data = value as? Data else { throw PairingError.keychainUnavailable }
    return data
  }

  private nonisolated func write(_ data: Data, to item: [String: Any]) throws {
    var status = SecItemUpdate(item as CFDictionary, [kSecValueData as String: data] as CFDictionary)
    if status == errSecItemNotFound {
      let addition = item.merging([kSecValueData as String: data, kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]) { $1 }
      status = SecItemAdd(addition as CFDictionary, nil)
    }
    guard status == errSecSuccess else { throw PairingError.keychainUnavailable }
  }

  private var sealingQuery: [String: Any] {
    var query = keychainQuery
    query[kSecAttrService as String] = "io.github.shifting-labs.shifting.companion.sealing-keys.v1"
    if role == .phone {
      query[kSecAttrAccessGroup as String] = AlertKeys.appGroup
    }
    return query
  }

  private nonisolated var memoQuery: [String: Any] {
    var query = keychainQuery
    query[kSecAttrService as String] = "io.github.shifting-labs.shifting.companion.memo.v1"
    return query
  }

  private var publicIdentityQuery: [String: Any] {
    var query = keychainQuery
    query[kSecAttrService as String] = "io.github.shifting-labs.shifting.companion.public-identity.v1"
    return query
  }

  private func existingIdentity() throws -> DeviceIdentity? {
    var value: CFTypeRef?
    var query = keychainQuery
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    let status = SecItemCopyMatching(query as CFDictionary, &value)
    if status == errSecSuccess, let data = value as? Data {
      do {
        return try DeviceIdentity.restore(data)
      } catch { throw PairingError.keychainUnavailable }
    }
    guard status == errSecItemNotFound else { throw PairingError.keychainUnavailable }
    return nil
  }

  private nonisolated var keychainQuery: [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "io.github.shifting-labs.shifting.companion.identity.v1",
      kSecAttrAccount as String: role.rawValue,
      kSecAttrSynchronizable as String: false,
      kSecUseDataProtectionKeychain as String: true,
    ]
  }
}
#endif
