// Usage: npm run qr -- https://your-zone.vercel.app
//    or: SITE_URL=https://your-zone.vercel.app npm run qr
// Writes print-ready files to ./qr (SVG for print shops, large PNG for quick use).
import { mkdir, writeFile } from "node:fs/promises";
import { readFileSync, existsSync } from "node:fs";
import QRCode from "qrcode";

function fromEnvFile() {
  for (const f of [".env.local", ".env"]) {
    if (!existsSync(f)) continue;
    const m = readFileSync(f, "utf8").match(/^SITE_URL=(.*)$/m);
    if (m && m[1].trim()) return m[1].trim().replace(/^["']|["']$/g, "");
  }
  return "";
}

const input = (process.argv[2] || process.env.SITE_URL || fromEnvFile()).trim();
if (!input) {
  console.error("No URL given. Run: npm run qr -- https://your-deployed-site.example");
  process.exit(1);
}

let url;
try {
  url = new URL(input);
} catch {
  console.error(`"${input}" is not a valid URL.`);
  process.exit(1);
}

const host = url.hostname;
const isLocal =
  host === "localhost" || host.endsWith(".local") || /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) || host === "0.0.0.0" || host === "[::1]";
if (isLocal) {
  console.error(`Refusing to build a QR code for a local address (${host}). Use the deployed public URL.`);
  process.exit(1);
}
if (url.protocol !== "https:") {
  console.error("The production QR code must use https://.");
  process.exit(1);
}

const target = url.toString();
const opts = { errorCorrectionLevel: "Q", margin: 4 };

await mkdir("qr", { recursive: true });
await writeFile("qr/registration-qr.svg", await QRCode.toString(target, { ...opts, type: "svg", color: { dark: "#000000", light: "#ffffff" } }));
await QRCode.toFile("qr/registration-qr.png", target, { ...opts, width: 2000, color: { dark: "#000000", light: "#ffffff" } });

console.log(`QR code for ${target}`);
console.log("  qr/registration-qr.svg  (vector, best for print)");
console.log("  qr/registration-qr.png  (2000 x 2000 px)");
console.log("Scan it with a phone before printing.");
