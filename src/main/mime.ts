/** Types by ending, the same as in the list that Wrangler uses (mime 3). Pages answers with exactly the type that was sent. */
const TYPES = Object.entries({
  'application/atom+xml': 'atom', 'application/dash+xml': 'mpd', 'application/epub+zip': 'epub', 'application/geo+json': 'geojson', 'application/gpx+xml': 'gpx', 'application/gzip': 'gz',
  'application/java-archive': 'jar', 'application/javascript': 'js mjs', 'application/json': 'json map', 'application/ld+json': 'jsonld', 'application/manifest+json': 'webmanifest', 'application/msword': 'doc',
  'application/mxf': 'mxf', 'application/node': 'cjs', 'application/pdf': 'pdf', 'application/pgp-signature': 'asc sig', 'application/postscript': 'ai eps ps', 'application/rss+xml': 'rss', 'application/rtf': 'rtf',
  'application/toml': 'toml', 'application/vnd.android.package-archive': 'apk', 'application/vnd.apple.mpegurl': 'm3u8', 'application/vnd.google-earth.kml+xml': 'kml', 'application/vnd.google-earth.kmz': 'kmz',
  'application/vnd.ms-excel': 'xls', 'application/vnd.ms-fontobject': 'eot', 'application/vnd.ms-powerpoint': 'ppt', 'application/vnd.rar': 'rar',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/wasm': 'wasm', 'application/x-7z-compressed': '7z', 'application/x-bzip2': 'bz2', 'application/x-chrome-extension': 'crx', 'application/x-httpd-php': 'php', 'application/x-redhat-package-manager': 'rpm',
  'application/x-sh': 'sh', 'application/x-shockwave-flash': 'swf', 'application/x-sql': 'sql', 'application/x-subrip': 'srt', 'application/x-tar': 'tar', 'application/x-web-app-manifest+json': 'webapp', 'application/x-xpinstall': 'xpi',
  'application/xhtml+xml': 'xhtml', 'application/xml': 'xml xsl', 'application/zip': 'zip',
  'audio/midi': 'mid midi', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'audio/ogg': 'ogg oga opus', 'audio/wav': 'wav', 'audio/webm': 'weba', 'audio/x-aac': 'aac', 'audio/x-flac': 'flac',
  'font/otf': 'otf', 'font/ttf': 'ttf', 'font/woff': 'woff', 'font/woff2': 'woff2',
  'image/apng': 'apng', 'image/avif': 'avif', 'image/bmp': 'bmp', 'image/gif': 'gif', 'image/heic': 'heic', 'image/heif': 'heif', 'image/jpeg': 'jpeg jpg', 'image/png': 'png', 'image/svg+xml': 'svg svgz', 'image/tiff': 'tif tiff',
  'image/vnd.adobe.photoshop': 'psd', 'image/vnd.microsoft.icon': 'ico', 'image/webp': 'webp',
  'model/gltf+json': 'gltf', 'model/gltf-binary': 'glb', 'model/obj': 'obj', 'model/vnd.usdz+zip': 'usdz',
  'text/cache-manifest': 'appcache', 'text/calendar': 'ics', 'text/css': 'css', 'text/csv': 'csv', 'text/html': 'html htm shtml', 'text/jsx': 'jsx', 'text/less': 'less', 'text/markdown': 'md markdown', 'text/mdx': 'mdx',
  'text/plain': 'txt text conf log', 'text/vtt': 'vtt', 'text/x-handlebars-template': 'hbs', 'text/x-scss': 'scss', 'text/x-vcard': 'vcf', 'text/yaml': 'yaml yml',
  'video/3gpp': '3gp', 'video/mp2t': 'ts', 'video/mp4': 'mp4', 'video/mpeg': 'mpeg mpg', 'video/ogg': 'ogv', 'video/quicktime': 'mov qt', 'video/webm': 'webm', 'video/x-flv': 'flv', 'video/x-m4v': 'm4v', 'video/x-matroska': 'mkv', 'video/x-msvideo': 'avi',
});
const BY_ENDING = new Map(TYPES.flatMap(([type, endings]) => endings.split(' ').map((ending) => [ending, type] as const)));

/** At the top of a folder, a name without a dot counts as an ending: that list does the same. */
export function typeOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  const ending = name.slice(name.lastIndexOf('.') + 1);
  return ((ending.length < name.length - 1 || !path.includes('/')) && BY_ENDING.get(ending)) || 'application/octet-stream';
}
