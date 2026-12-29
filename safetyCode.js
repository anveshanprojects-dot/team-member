function getDescriptionFingerprints(description) {
  if (!description?.sdp) return []
  return [...new Set([...description.sdp.matchAll(/^a=fingerprint:\s*([^\r\n]+)/gm)].map((match) => match[1].trim()))]
}

export async function createSafetyCode(localDescription, remoteDescription) {
  const fingerprints = [...new Set([
    ...getDescriptionFingerprints(localDescription),
    ...getDescriptionFingerprints(remoteDescription),
  ])].sort()
  if (fingerprints.length < 2 || !globalThis.crypto?.subtle) return ''
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(fingerprints.join('|')))
  const code = [...new Uint8Array(digest)].slice(0, 10).map((part) => part.toString(16).padStart(2, '0')).join('').toUpperCase()
  return code.match(/.{1,4}/g).join(' ')
}
