import {
  AccountAddress,
  AnyPublicKey,
  AnyPublicKeyVariant,
  Deserializer,
  Ed25519PrivateKey,
  Ed25519PublicKey,
  MultiEd25519PublicKey,
  MultiKey,
  type PublicKey,
  Serializer,
  SigningScheme
} from '@aptos-labs/ts-sdk'
import { MlDsa44PublicKey } from '@aptos-labs/ts-sdk/ml-dsa-44'
import { SlhDsaSha2128sPublicKey } from '@aptos-labs/ts-sdk/slh-dsa-sha2-128s'
import { describe, expect, it } from 'vitest'

import { AccountInfo } from './AccountInfo.js'

function ed25519PublicKey(): Ed25519PublicKey {
  return Ed25519PrivateKey.generate().publicKey()
}

function mlDsa44PublicKey(fill = 0xab): MlDsa44PublicKey {
  return new MlDsa44PublicKey(new Uint8Array(MlDsa44PublicKey.LENGTH).fill(fill))
}

function slhDsaPublicKey(fill = 0xab): SlhDsaSha2128sPublicKey {
  return new SlhDsaSha2128sPublicKey(new Uint8Array(SlhDsaSha2128sPublicKey.LENGTH).fill(fill))
}

function roundTrip(info: AccountInfo): AccountInfo {
  const serializer = new Serializer()
  info.serialize(serializer)
  return AccountInfo.deserialize(new Deserializer(serializer.toUint8Array()))
}

function variantByteOf(info: AccountInfo): number {
  const serializer = new Serializer()
  info.serialize(serializer)
  const bytes = serializer.toUint8Array()
  // BCS layout: AccountAddress (32 bytes) || ULEB128 variant || pubkey || ULEB128 ansName length || ansName
  return bytes[AccountAddress.LENGTH] as number
}

const ADDRESS = AccountAddress.from('0x1')

/**
 * Simulate an object built by a different copy of `@aptos-labs/ts-sdk` (e.g. one
 * bundled in a browser-extension wallet): same fields and methods, but a
 * prototype chain that doesn't include this copy's classes, so `instanceof` fails.
 */
const foreignProtos = new Map<object, object>()
function foreignProto(proto: object | null): object | null {
  if (proto === null || proto === Object.prototype) return proto
  const cached = foreignProtos.get(proto)
  if (cached) return cached
  const copy = Object.create(foreignProto(Object.getPrototypeOf(proto)))
  for (const key of Reflect.ownKeys(proto)) {
    if (key === 'constructor') continue
    Object.defineProperty(
      copy,
      key,
      Object.getOwnPropertyDescriptor(proto, key) as PropertyDescriptor
    )
  }
  foreignProtos.set(proto, copy)
  return copy
}
function foreign<T>(value: T): T {
  if (typeof value !== 'object' || value === null) return value
  if (ArrayBuffer.isView(value)) return value
  if (Array.isArray(value)) return value.map(foreign) as T
  const copy = Object.create(foreignProto(Object.getPrototypeOf(value)))
  for (const key of Reflect.ownKeys(value)) {
    copy[key] = foreign((value as Record<PropertyKey, unknown>)[key])
  }
  return copy
}

describe('AccountInfo BCS wire format', () => {
  it('tags Ed25519PublicKey with SigningScheme.Ed25519', () => {
    const info = new AccountInfo({ address: ADDRESS, publicKey: ed25519PublicKey() })
    expect(variantByteOf(info)).toBe(SigningScheme.Ed25519)
  })

  it('tags MultiEd25519PublicKey with SigningScheme.MultiEd25519', () => {
    const publicKey = new MultiEd25519PublicKey({
      publicKeys: [ed25519PublicKey(), ed25519PublicKey()],
      threshold: 1
    })
    const info = new AccountInfo({ address: ADDRESS, publicKey })
    expect(variantByteOf(info)).toBe(SigningScheme.MultiEd25519)
  })

  it('tags AnyPublicKey with SigningScheme.SingleKey', () => {
    const info = new AccountInfo({
      address: ADDRESS,
      publicKey: new AnyPublicKey(ed25519PublicKey())
    })
    expect(variantByteOf(info)).toBe(SigningScheme.SingleKey)
  })

  it('tags MultiKey with SigningScheme.MultiKey', () => {
    const publicKey = new MultiKey({
      publicKeys: [new AnyPublicKey(ed25519PublicKey()), new AnyPublicKey(ed25519PublicKey())],
      signaturesRequired: 1
    })
    const info = new AccountInfo({ address: ADDRESS, publicKey })
    expect(variantByteOf(info)).toBe(SigningScheme.MultiKey)
  })

  it('throws on serialize when given an unsupported public key', () => {
    const fakePublicKey = { serialize() {} } as unknown as Ed25519PublicKey
    const info = new AccountInfo({ address: ADDRESS, publicKey: fakePublicKey })
    expect(() => info.serialize(new Serializer())).toThrow(/Unsupported public key/)
  })

  it('throws on serialize when given a bare SlhDsaSha2128sPublicKey instead of AnyPublicKey', () => {
    const info = new AccountInfo({ address: ADDRESS, publicKey: slhDsaPublicKey() })
    expect(() => info.serialize(new Serializer())).toThrow(/Unsupported public key/)
  })

  it('throws on serialize when given a bare MlDsa44PublicKey instead of AnyPublicKey', () => {
    const info = new AccountInfo({ address: ADDRESS, publicKey: mlDsa44PublicKey() })
    expect(() => info.serialize(new Serializer())).toThrow(/Unsupported public key/)
  })

  it('throws on deserialize when the variant byte is unknown', () => {
    const serializer = new Serializer()
    ADDRESS.serialize(serializer)
    serializer.serializeU32AsUleb128(99)
    expect(() => AccountInfo.deserialize(new Deserializer(serializer.toUint8Array()))).toThrow(
      /Unknown variant index/
    )
  })
})

describe('AccountInfo round-trip', () => {
  it('round-trips an Ed25519 account with no ansName', () => {
    const publicKey = ed25519PublicKey()
    const original = new AccountInfo({ address: ADDRESS, publicKey })
    const decoded = roundTrip(original)
    expect(decoded.address.equals(original.address)).toBe(true)
    expect(decoded.publicKey).toBeInstanceOf(Ed25519PublicKey)
    expect((decoded.publicKey as Ed25519PublicKey).toUint8Array()).toEqual(publicKey.toUint8Array())
    expect(decoded.ansName).toBeUndefined()
  })

  it('round-trips a non-empty ansName', () => {
    const original = new AccountInfo({
      address: ADDRESS,
      publicKey: ed25519PublicKey(),
      ansName: 'alice.apt'
    })
    expect(roundTrip(original).ansName).toBe('alice.apt')
  })

  it('decodes an omitted ansName back to undefined (not empty string)', () => {
    const original = new AccountInfo({ address: ADDRESS, publicKey: ed25519PublicKey() })
    const decoded = roundTrip(original)
    expect(decoded.ansName).toBeUndefined()
    expect(decoded.ansName).not.toBe('')
  })

  it('round-trips an AnyPublicKey through the SingleKey variant', () => {
    const original = new AccountInfo({
      address: ADDRESS,
      publicKey: new AnyPublicKey(ed25519PublicKey())
    })
    expect(roundTrip(original).publicKey).toBeInstanceOf(AnyPublicKey)
  })

  it('round-trips a MultiEd25519PublicKey', () => {
    const publicKey = new MultiEd25519PublicKey({
      publicKeys: [ed25519PublicKey(), ed25519PublicKey()],
      threshold: 1
    })
    const original = new AccountInfo({ address: ADDRESS, publicKey })
    expect(roundTrip(original).publicKey).toBeInstanceOf(MultiEd25519PublicKey)
  })

  it('round-trips a MultiKey', () => {
    const publicKey = new MultiKey({
      publicKeys: [new AnyPublicKey(ed25519PublicKey()), new AnyPublicKey(ed25519PublicKey())],
      signaturesRequired: 1
    })
    const original = new AccountInfo({ address: ADDRESS, publicKey })
    expect(roundTrip(original).publicKey).toBeInstanceOf(MultiKey)
  })

  it('round-trips an SLH-DSA-SHA2-128s AnyPublicKey through the SingleKey variant', () => {
    const slhKey = slhDsaPublicKey()
    const anyKey = new AnyPublicKey(slhKey)
    const original = new AccountInfo({
      address: anyKey.authKey().derivedAddress(),
      publicKey: anyKey
    })
    expect(variantByteOf(original)).toBe(SigningScheme.SingleKey)

    const decoded = roundTrip(original)
    expect(decoded.address.equals(original.address)).toBe(true)
    expect(decoded.publicKey).toBeInstanceOf(AnyPublicKey)
    const decodedAny = decoded.publicKey as AnyPublicKey
    expect(decodedAny.variant).toBe(AnyPublicKeyVariant.SlhDsaSha2_128s)
    expect(decodedAny.publicKey).toBeInstanceOf(SlhDsaSha2128sPublicKey)
    expect((decodedAny.publicKey as SlhDsaSha2128sPublicKey).toUint8Array()).toEqual(
      slhKey.toUint8Array()
    )
  })

  it('round-trips a mixed Ed25519 + SLH-DSA-SHA2-128s MultiKey', () => {
    const edKey = ed25519PublicKey()
    const slhKey = slhDsaPublicKey(0xcd)
    const publicKey = new MultiKey({
      publicKeys: [new AnyPublicKey(edKey), new AnyPublicKey(slhKey)],
      signaturesRequired: 2
    })
    const original = new AccountInfo({
      address: publicKey.authKey().derivedAddress(),
      publicKey
    })
    expect(variantByteOf(original)).toBe(SigningScheme.MultiKey)

    const decoded = roundTrip(original)
    expect(decoded.address.equals(original.address)).toBe(true)
    expect(decoded.publicKey).toBeInstanceOf(MultiKey)
    const decodedMulti = decoded.publicKey as MultiKey
    expect(decodedMulti.signaturesRequired).toBe(2)
    expect(decodedMulti.publicKeys).toHaveLength(2)
    expect(decodedMulti.publicKeys[0]?.variant).toBe(AnyPublicKeyVariant.Ed25519)
    const decodedSlhAny = decodedMulti.publicKeys[1]
    expect(decodedSlhAny?.variant).toBe(AnyPublicKeyVariant.SlhDsaSha2_128s)
    expect(decodedSlhAny?.publicKey).toBeInstanceOf(SlhDsaSha2128sPublicKey)
    expect(
      (decodedSlhAny?.publicKey as SlhDsaSha2128sPublicKey | undefined)?.toUint8Array()
    ).toEqual(slhKey.toUint8Array())
  })

  it('round-trips an ML-DSA-44 AnyPublicKey through the SingleKey variant', () => {
    const mlDsaKey = mlDsa44PublicKey()
    const anyKey = new AnyPublicKey(mlDsaKey)
    const original = new AccountInfo({
      address: anyKey.authKey().derivedAddress(),
      publicKey: anyKey
    })
    expect(variantByteOf(original)).toBe(SigningScheme.SingleKey)

    const decoded = roundTrip(original)
    expect(decoded.address.equals(original.address)).toBe(true)
    expect(decoded.publicKey).toBeInstanceOf(AnyPublicKey)
    const decodedAny = decoded.publicKey as AnyPublicKey
    expect(decodedAny.variant).toBe(AnyPublicKeyVariant.MlDsa44)
    expect(decodedAny.publicKey).toBeInstanceOf(MlDsa44PublicKey)
    expect((decodedAny.publicKey as MlDsa44PublicKey).toUint8Array()).toEqual(
      mlDsaKey.toUint8Array()
    )
  })

  it('round-trips a mixed Ed25519 + ML-DSA-44 MultiKey', () => {
    const edKey = ed25519PublicKey()
    const mlDsaKey = mlDsa44PublicKey(0xcd)
    const publicKey = new MultiKey({
      publicKeys: [new AnyPublicKey(edKey), new AnyPublicKey(mlDsaKey)],
      signaturesRequired: 2
    })
    const original = new AccountInfo({
      address: publicKey.authKey().derivedAddress(),
      publicKey
    })
    expect(variantByteOf(original)).toBe(SigningScheme.MultiKey)

    const decoded = roundTrip(original)
    expect(decoded.address.equals(original.address)).toBe(true)
    expect(decoded.publicKey).toBeInstanceOf(MultiKey)
    const decodedMulti = decoded.publicKey as MultiKey
    expect(decodedMulti.signaturesRequired).toBe(2)
    expect(decodedMulti.publicKeys).toHaveLength(2)
    expect(decodedMulti.publicKeys[0]?.variant).toBe(AnyPublicKeyVariant.Ed25519)
    const decodedMlDsaAny = decodedMulti.publicKeys[1]
    expect(decodedMlDsaAny?.variant).toBe(AnyPublicKeyVariant.MlDsa44)
    expect(decodedMlDsaAny?.publicKey).toBeInstanceOf(MlDsa44PublicKey)
    expect((decodedMlDsaAny?.publicKey as MlDsa44PublicKey | undefined)?.toUint8Array()).toEqual(
      mlDsaKey.toUint8Array()
    )
  })
})

describe('AccountInfo constructor', () => {
  it('normalizes a string address through AccountAddress.from()', () => {
    const info = new AccountInfo({ address: '0x1', publicKey: ed25519PublicKey() })
    expect(info.address).toBeInstanceOf(AccountAddress)
    expect(info.address.equals(AccountAddress.ONE)).toBe(true)
  })

  it('accepts an AccountAddress instance directly', () => {
    const info = new AccountInfo({ address: AccountAddress.ONE, publicKey: ed25519PublicKey() })
    expect(info.address.equals(AccountAddress.ONE)).toBe(true)
  })
})

describe('AccountInfo with public keys from another ts-sdk copy', () => {
  const cases: [string, () => PublicKey, SigningScheme][] = [
    ['Ed25519PublicKey', () => ed25519PublicKey(), SigningScheme.Ed25519],
    [
      'MultiEd25519PublicKey',
      () =>
        new MultiEd25519PublicKey({
          publicKeys: [ed25519PublicKey(), ed25519PublicKey()],
          threshold: 1
        }),
      SigningScheme.MultiEd25519
    ],
    ['AnyPublicKey', () => new AnyPublicKey(ed25519PublicKey()), SigningScheme.SingleKey],
    ['SLH-DSA AnyPublicKey', () => new AnyPublicKey(slhDsaPublicKey()), SigningScheme.SingleKey],
    ['ML-DSA-44 AnyPublicKey', () => new AnyPublicKey(mlDsa44PublicKey()), SigningScheme.SingleKey],
    [
      'MultiKey',
      () =>
        new MultiKey({
          publicKeys: [new AnyPublicKey(ed25519PublicKey()), new AnyPublicKey(slhDsaPublicKey())],
          signaturesRequired: 1
        }),
      SigningScheme.MultiKey
    ],
    [
      'ML-DSA-44 MultiKey',
      () =>
        new MultiKey({
          publicKeys: [new AnyPublicKey(ed25519PublicKey()), new AnyPublicKey(mlDsa44PublicKey())],
          signaturesRequired: 1
        }),
      SigningScheme.MultiKey
    ]
  ]

  it.each(cases)('serializes a foreign %s like a local one', (_name, makeKey, scheme) => {
    const publicKey = makeKey()
    const foreignKey = foreign(publicKey)
    expect(foreignKey).not.toBeInstanceOf(publicKey.constructor)

    const local = new AccountInfo({ address: ADDRESS, publicKey })
    const fromWallet = new AccountInfo({ address: ADDRESS, publicKey: foreignKey })

    expect(variantByteOf(fromWallet)).toBe(scheme)
    expect(fromWallet.bcsToBytes()).toEqual(local.bcsToBytes())
    expect(roundTrip(fromWallet).publicKey).toBeInstanceOf(publicKey.constructor)
  })

  it('throws on serialize when the public key is not an object', () => {
    const info = new AccountInfo({ address: ADDRESS, publicKey: null as unknown as PublicKey })
    expect(() => info.serialize(new Serializer())).toThrow(/Unsupported public key/)
  })

  it('still rejects a foreign bare SlhDsaSha2128sPublicKey', () => {
    const info = new AccountInfo({ address: ADDRESS, publicKey: foreign(slhDsaPublicKey()) })
    expect(() => info.serialize(new Serializer())).toThrow(/Unsupported public key/)
  })

  it('still rejects a foreign bare MlDsa44PublicKey', () => {
    const info = new AccountInfo({ address: ADDRESS, publicKey: foreign(mlDsa44PublicKey()) })
    expect(() => info.serialize(new Serializer())).toThrow(/Unsupported public key/)
  })
})
