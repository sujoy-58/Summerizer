import fs from "node:fs/promises";
import path from "node:path";

function getAssetName() {
  if (process.platform === "linux" && process.arch === "x64") {
    return "yt-dlp_linux";
  }

  if (process.platform === "linux" && process.arch === "arm64") {
    return "yt-dlp_linux_aarch64";
  }

  if (process.platform === "win32" && process.arch === "x64") {
    return "yt-dlp.exe";
  }

  if (process.platform === "darwin") {
    return "yt-dlp_macos";
  }

  throw new Error(
    `No configured standalone yt-dlp binary for ${process.platform}/${process.arch}.`
  );
}

const asset = getAssetName();
const url = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`;
const binDirectory = path.join(process.cwd(), "bin");
const outputName = process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp";
const destination = path.join(binDirectory, outputName);
const temporary = `${destination}.download`;

await fs.mkdir(binDirectory, { recursive: true });

console.log(`[yt-dlp] Downloading ${asset} for ${process.platform}/${process.arch}`);

const response = await fetch(url, {
  redirect: "follow",
  headers: {
    "User-Agent": "Summerizer-yt-dlp-installer"
  }
});

if (!response.ok) {
  throw new Error(
    `Could not download yt-dlp (${response.status} ${response.statusText}). URL: ${url}`
  );
}

const data = Buffer.from(await response.arrayBuffer());

if (data.length < 1_000_000) {
  throw new Error(
    `Downloaded yt-dlp file is unexpectedly small (${data.length} bytes).`
  );
}

await fs.writeFile(temporary, data);

if (process.platform !== "win32") {
  await fs.chmod(temporary, 0o755);
}

await fs.rename(temporary, destination);

console.log(`[yt-dlp] Installed at ${destination} (${data.length} bytes).`);
