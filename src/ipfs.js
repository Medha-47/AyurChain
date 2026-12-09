import "dotenv/config";

const JWT = process.env.PINATA_JWT || "";
export const ipfsEnabled = !!JWT;
export const GATEWAY = process.env.IPFS_GATEWAY || "https://ipfs.io/ipfs/";

/** Pin exact bytes to IPFS through Pinata. Returns the CID, or null (never throws). */
export async function pinBytes(name, bytes, mime) {
  if (!JWT) return null;
  try {
    const form = new FormData();
    form.append("file", new Blob([bytes], { type: mime }), name);
    const r = await fetch("https://api.pinata.cloud/pinning/pinFileToIPFS", {
      method: "POST",
      headers: { Authorization: "Bearer " + JWT },
      body: form,
    });
    if (!r.ok) return null;
    const j = await r.json();
    return j.IpfsHash || null;
  } catch {
    return null;
  }
}