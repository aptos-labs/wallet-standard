import {
  AccountAddress,
  type AccountAddressInput,
  AnyPublicKey,
  type Deserializer,
  Ed25519PublicKey,
  MultiEd25519PublicKey,
  MultiKey,
  type PublicKey,
  Serializable,
  type Serializer,
  SigningScheme
} from '@aptos-labs/ts-sdk'

export interface AccountInfoInput {
  address: AccountAddressInput
  publicKey: PublicKey
  ansName?: string
}

/**
 * Determine the `SigningScheme` tag for a public key.
 *
 * `instanceof` is tried first, then a structural check, because the public key
 * is often created by a different copy of `@aptos-labs/ts-sdk` than this
 * package's (e.g. one bundled in a browser-extension wallet), in which case
 * `instanceof` fails even though the key is valid.
 */
function signingSchemeOf(publicKey: PublicKey): SigningScheme | undefined {
  if (publicKey instanceof Ed25519PublicKey) return SigningScheme.Ed25519
  if (publicKey instanceof MultiEd25519PublicKey) return SigningScheme.MultiEd25519
  if (publicKey instanceof AnyPublicKey) return SigningScheme.SingleKey
  if (publicKey instanceof MultiKey) return SigningScheme.MultiKey

  if (typeof publicKey !== 'object' || publicKey === null) return undefined
  // Order matters: multi-key shapes are checked before single-key ones.
  if (MultiKey.isInstance(publicKey)) return SigningScheme.MultiKey
  if ('publicKeys' in publicKey && 'threshold' in publicKey) return SigningScheme.MultiEd25519
  if (AnyPublicKey.isInstance(publicKey)) return SigningScheme.SingleKey
  // Excludes other 32-byte keys (e.g. a bare SLH-DSA key) via their `keyType`.
  if (Ed25519PublicKey.isInstance(publicKey)) return SigningScheme.Ed25519
  return undefined
}

export class AccountInfo extends Serializable {
  readonly address: AccountAddress
  readonly publicKey: PublicKey
  readonly ansName?: string

  constructor({ address, publicKey, ansName }: AccountInfoInput) {
    super()
    this.address = AccountAddress.from(address)
    this.publicKey = publicKey
    this.ansName = ansName
  }

  serialize(serializer: Serializer) {
    this.address.serialize(serializer)
    const scheme = signingSchemeOf(this.publicKey)
    if (scheme === undefined) {
      throw new Error('Unsupported public key')
    }
    serializer.serializeU32AsUleb128(scheme)
    this.publicKey.serialize(serializer)
    serializer.serializeStr(this.ansName ?? '')
  }

  static deserialize(deserializer: Deserializer) {
    const address = AccountAddress.deserialize(deserializer)
    const variant = deserializer.deserializeUleb128AsU32()
    let publicKey: PublicKey
    switch (variant) {
      case SigningScheme.Ed25519:
        publicKey = Ed25519PublicKey.deserialize(deserializer)
        break
      case SigningScheme.MultiEd25519:
        publicKey = MultiEd25519PublicKey.deserialize(deserializer)
        break
      case SigningScheme.SingleKey:
        publicKey = AnyPublicKey.deserialize(deserializer)
        break
      case SigningScheme.MultiKey:
        publicKey = MultiKey.deserialize(deserializer)
        break
      default:
        throw new Error(`Unknown variant index for WrappedPublicKey: ${variant}`)
    }
    const ansName = deserializer.deserializeStr() || undefined
    return new AccountInfo({ address, publicKey, ansName })
  }
}
