const express = require("express");
const path = require("path");
const fs = require("fs");
const os = require("os");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
const mimePkg = require("mime");
const mime = mimePkg.default || mimePkg;

const app = express();

const PORT = Number(process.env.PORT) || 8000;
const HOST = "0.0.0.0";
const IS_WIN = process.platform === "win32";
const DEFAULT_SHARED_DIR = IS_WIN
    ? "D:\\Server_Files"
    : "/storage/emulated/0/NearShare";
const customSharedDir = process.env.SHARED_DIR && process.env.SHARED_DIR.trim();
const ROOT_FOLDER = path.resolve(customSharedDir || DEFAULT_SHARED_DIR);
const WATCH_STATE_FILE = path.join(__dirname, ".watch-state.json");
const ROOT_NORMALIZED = IS_WIN ? ROOT_FOLDER.toLowerCase() : ROOT_FOLDER;

// Ensure shared folder exists on startup
try {
    if (!fs.existsSync(ROOT_FOLDER)) {
        fs.mkdirSync(ROOT_FOLDER, { recursive: true });
        console.log(`Created shared folder: ${ROOT_FOLDER}`);
    }
} catch (err) {
    console.error(`WARNING: Unable to create shared folder "${ROOT_FOLDER}": ${err.message}`);
    if (!IS_WIN) {
        console.error(
            "On Android/Termux, run `termux-setup-storage` and grant storage permission, or set SHARED_DIR to a writable path."
        );
    }
}
const MAX_RANGE_CHUNK = 8 * 1024 * 1024; // 8 MB chunks for smooth seeking & low RAM/disk contention
const MAX_TEXT_PREVIEW_BYTES = 512 * 1024; // 512 KB cap for in-browser code/text preview
const CACHE_TTL_MS = 60 * 1000; // 1 minute vault index cache

// Detect optional ffmpeg
let ffmpegAvailable = false;
try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore", timeout: 2000 });
    ffmpegAvailable = true;
} catch {
    ffmpegAvailable = false;
}

// Explicit MIME overrides (ensures optimal streaming & browser handling)
const MIME_OVERRIDES = {
    mp4: "video/mp4",
    m4v: "video/mp4",
    mov: "video/quicktime",
    webm: "video/webm",
    mkv: "video/x-matroska",
    avi: "video/x-msvideo",
    wmv: "video/x-ms-wmv",
    flv: "video/x-flv",
    "3gp": "video/3gpp",
    ogv: "video/ogg",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    ogg: "audio/ogg",
    opus: "audio/ogg",
    flac: "audio/flac",
    m4a: "audio/mp4",
    aac: "audio/aac",
    wma: "audio/x-ms-wma",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    gif: "image/gif",
    webp: "image/webp",
    svg: "image/svg+xml",
    bmp: "image/bmp",
    ico: "image/x-icon",
    avif: "image/avif",
    pdf: "application/pdf",
    vtt: "text/vtt; charset=utf-8",
    srt: "text/plain; charset=utf-8",
    txt: "text/plain; charset=utf-8",
    md: "text/plain; charset=utf-8",
    log: "text/plain; charset=utf-8",
    csv: "text/plain; charset=utf-8",
    json: "application/json; charset=utf-8",
    xml: "text/plain; charset=utf-8",
    yaml: "text/plain; charset=utf-8",
    yml: "text/plain; charset=utf-8",
    sql: "text/plain; charset=utf-8",
    py: "text/plain; charset=utf-8",
    js: "text/plain; charset=utf-8",
    mjs: "text/plain; charset=utf-8",
    ts: "text/plain; charset=utf-8",
    jsx: "text/plain; charset=utf-8",
    tsx: "text/plain; charset=utf-8",
    c: "text/plain; charset=utf-8",
    cpp: "text/plain; charset=utf-8",
    h: "text/plain; charset=utf-8",
    java: "text/plain; charset=utf-8",
    cs: "text/plain; charset=utf-8",
    go: "text/plain; charset=utf-8",
    rs: "text/plain; charset=utf-8",
    php: "text/plain; charset=utf-8",
    rb: "text/plain; charset=utf-8",
    sh: "text/plain; charset=utf-8",
    bat: "text/plain; charset=utf-8",
    ps1: "text/plain; charset=utf-8",
    css: "text/plain; charset=utf-8",
    html: "text/plain; charset=utf-8",
    htm: "text/plain; charset=utf-8",
    ini: "text/plain; charset=utf-8",
    env: "text/plain; charset=utf-8"
};

const EXT_CATEGORIES = {
    image: new Set(["jpg", "jpeg", "png", "gif", "webp", "svg", "bmp", "ico", "avif", "heic", "heif"]),
    video: new Set(["mp4", "m4v", "mkv", "webm", "mov", "avi", "wmv", "flv", "3gp", "ogv", "mpg", "mpeg"]),
    audio: new Set(["mp3", "wav", "ogg", "opus", "flac", "m4a", "aac", "wma"]),
    pdf: new Set(["pdf"]),
    code: new Set([
        "js", "mjs", "cjs", "jsx", "ts", "tsx", "py", "java", "c", "cpp", "h", "hpp",
        "cs", "go", "rs", "php", "rb", "sql", "html", "htm", "css", "scss", "json",
        "xml", "yaml", "yml", "sh", "bat", "ps1", "toml", "ini", "gradle"
    ]),
    text: new Set(["txt", "md", "csv", "log", "rtf", "srt", "vtt"]),
    document: new Set(["doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp"]),
    archive: new Set(["zip", "rar", "7z", "tar", "gz", "bz2", "xz", "iso"])
};

const HIDDEN_NAMES = new Set([".nomedia", ".uuid", ".database_uuid", "thumbs.db", "desktop.ini", ".ds_store"]);
const RESERVED_WIN_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

// Disable Express x-powered-by header
app.disable("x-powered-by");

// JSON parser for small control endpoints (mkdir, rename, watch-progress)
app.use(express.json({ limit: "1mb" }));

// CORS headers so local LAN tools/TVs/scripts can also fetch cleanly
app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    next();
});

// Serve frontend static assets with sensible caching
app.use(
    express.static(path.join(__dirname, "public"), {
        etag: true,
        lastModified: true,
        maxAge: "5m"
    })
);

/* =========================================
   HELPERS: PATHS, TYPES, NETWORK, CACHE
========================================= */

function getExtension(filename) {
    const idx = filename.lastIndexOf(".");
    if (idx <= 0 || idx === filename.length - 1) return "";
    return filename.slice(idx + 1).toLowerCase();
}

function getBaseNameNoExt(filename) {
    const idx = filename.lastIndexOf(".");
    if (idx <= 0) return filename;
    return filename.slice(0, idx);
}

function getCategory(filename, isDir = false) {
    if (isDir) return "folder";
    const ext = getExtension(filename);
    if (!ext) return "binary";
    for (const [cat, set] of Object.entries(EXT_CATEGORIES)) {
        if (set.has(ext)) return cat;
    }
    return "binary";
}

function getMimeType(filePath) {
    const ext = getExtension(path.basename(filePath));
    // Note: .ts can be MPEG-TS video or TypeScript; treat as text if small/code, fallback to mime
    if (ext && MIME_OVERRIDES[ext]) {
        return MIME_OVERRIDES[ext];
    }
    return mime.getType(filePath) || "application/octet-stream";
}

function isHiddenEntry(name) {
    const lower = name.toLowerCase();
    return lower.startsWith(".") || HIDDEN_NAMES.has(lower);
}

function toRelUrlPath(fullPath) {
    const rel = path.relative(ROOT_FOLDER, fullPath);
    if (!rel || rel === ".") return "";
    return rel.split(path.sep).join("/");
}

function normalizeRelInput(input) {
    if (typeof input !== "string") return "";
    return input.replace(/\\/g, "/").replace(/^\/+/, "").trim();
}

function isInsideRoot(targetPath) {
    const resolved = path.resolve(targetPath);
    const norm = IS_WIN ? resolved.toLowerCase() : resolved;
    return norm === ROOT_NORMALIZED || norm.startsWith(ROOT_NORMALIZED + path.sep);
}

function resolveSafePath(relInput = "", { checkRealpath = true } = {}) {
    if (typeof relInput !== "string" || relInput.includes("\0")) {
        return null;
    }
    const cleaned = normalizeRelInput(relInput);
    const resolved = path.resolve(ROOT_FOLDER, cleaned);

    if (!isInsideRoot(resolved)) {
        return null;
    }

    if (checkRealpath && fs.existsSync(resolved)) {
        try {
            const realRoot = fs.realpathSync(ROOT_FOLDER);
            const realTarget = fs.realpathSync(resolved);
            const normRoot = IS_WIN ? realRoot.toLowerCase() : realRoot;
            const normTarget = IS_WIN ? realTarget.toLowerCase() : realTarget;
            if (normTarget !== normRoot && !normTarget.startsWith(normRoot + path.sep)) {
                return null;
            }
        } catch {
            return null;
        }
    }

    return resolved;
}

function sanitizeFileName(name) {
    if (typeof name !== "string") return "";
    // Remove path separators, control chars, Windows illegal characters
    let clean = name
        .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
        .replace(/^\.+/, "")
        .replace(/[. ]+$/, "")
        .trim();

    if (!clean || clean === "." || clean === "..") return "";
    if (RESERVED_WIN_NAMES.test(clean)) {
        clean = `_${clean}`;
    }
    if (clean.length > 200) {
        const ext = getExtension(clean);
        const base = getBaseNameNoExt(clean).slice(0, 190);
        clean = ext ? `${base}.${ext}` : base;
    }
    return clean;
}

function getUniqueFilePath(dirPath, fileName) {
    let target = path.join(dirPath, fileName);
    if (!fs.existsSync(target)) return { target, finalName: fileName };

    const ext = getExtension(fileName);
    const base = getBaseNameNoExt(fileName);
    let counter = 1;
    while (counter < 1000) {
        const candidate = ext ? `${base} (${counter}).${ext}` : `${base} (${counter})`;
        target = path.join(dirPath, candidate);
        if (!fs.existsSync(target)) return { target, finalName: candidate };
        counter++;
    }
    const stamped = ext ? `${base}-${Date.now()}.${ext}` : `${base}-${Date.now()}`;
    return { target: path.join(dirPath, stamped), finalName: stamped };
}

function getLanUrls() {
    let interfaces = {};
    try {
        interfaces = os.networkInterfaces() || {};
    } catch {
        // Android 11+ / restricted environments may block netlink access
        return [];
    }
    const urls = [];

    for (const [name, addrs] of Object.entries(interfaces)) {
        if (!addrs) continue;
        for (const addr of addrs) {
            if (addr.family !== "IPv4" || addr.internal) continue;
            // Prioritize private LAN addresses (192.168.x.x, 10.x.x.x, 172.16-31.x.x)
            const ip = addr.address;
            let priority = 3;
            if (ip.startsWith("192.168.")) priority = 0;
            else if (ip.startsWith("10.")) priority = 1;
            else if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) priority = 2;
            // Deprioritize virtual adapters
            if (/virtual|vmware|vbox|hyper-v|wsl|docker|loopback|tailscale/i.test(name)) {
                priority += 5;
            }
            urls.push({
                name,
                address: ip,
                url: `http://${ip}:${PORT}`,
                priority
            });
        }
    }

    urls.sort((a, b) => a.priority - b.priority || a.address.localeCompare(b.address));
    return urls.map(({ name, address, url }) => ({ name, address, url }));
}

function buildBreadcrumbs(relPath) {
    if (!relPath) return [];
    const parts = relPath.split("/").filter(Boolean);
    const crumbs = [];
    let acc = "";
    for (const part of parts) {
        acc = acc ? `${acc}/${part}` : part;
        crumbs.push({ name: part, path: acc });
    }
    return crumbs;
}

function findMatchingSubtitle(videoFullPath) {
    const dir = path.dirname(videoFullPath);
    const base = getBaseNameNoExt(path.basename(videoFullPath));
    const candidates = [
        `${base}.vtt`,
        `${base}.srt`,
        `${base}.en.vtt`,
        `${base}.en.srt`
    ];
    for (const cand of candidates) {
        const subFull = path.join(dir, cand);
        if (fs.existsSync(subFull) && isInsideRoot(subFull)) {
            return {
                name: cand,
                path: toRelUrlPath(subFull),
                ext: getExtension(cand)
            };
        }
    }
    return null;
}

function computeETag(stats) {
    const raw = `${stats.size}-${Math.floor(stats.mtimeMs)}`;
    return `"${crypto.createHash("sha1").update(raw).digest("hex").slice(0, 16)}"`;
}

function getDiskInfo() {
    try {
        if (typeof fs.statfsSync === "function") {
            const s = fs.statfsSync(ROOT_FOLDER);
            const total = Number(s.blocks) * Number(s.bsize);
            const free = Number(s.bavail) * Number(s.bsize);
            return {
                total,
                free,
                used: Math.max(0, total - free)
            };
        }
    } catch {
        // Ignore on unsupported filesystems
    }
    return null;
}

/* =========================================
   VAULT INDEX CACHE (FAST SEARCH & MEDIA)
========================================= */

let vaultIndexCache = {
    timestamp: 0,
    items: [],
    stats: null
};

function invalidateCache() {
    vaultIndexCache.timestamp = 0;
}

function buildVaultIndex(force = false) {
    const now = Date.now();
    if (!force && vaultIndexCache.timestamp && now - vaultIndexCache.timestamp < CACHE_TTL_MS) {
        return vaultIndexCache;
    }

    const items = [];
    const stats = {
        totalFiles: 0,
        totalFolders: 0,
        totalSize: 0,
        images: 0,
        videos: 0,
        audio: 0,
        documents: 0
    };

    if (!fs.existsSync(ROOT_FOLDER)) {
        vaultIndexCache = { timestamp: now, items, stats };
        return vaultIndexCache;
    }

    const stack = [ROOT_FOLDER];

    while (stack.length > 0) {
        const dir = stack.pop();
        let entries = [];
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
            continue;
        }

        const entryNamesLower = new Set(entries.map((e) => e.name.toLowerCase()));

        for (const entry of entries) {
            const fullPath = path.join(dir, entry.name);
            const relPath = toRelUrlPath(fullPath);
            const hidden = isHiddenEntry(entry.name);

            if (entry.isDirectory()) {
                if (!hidden) {
                    stats.totalFolders++;
                    items.push({
                        name: entry.name,
                        path: relPath,
                        folder: toRelUrlPath(dir),
                        type: "folder",
                        category: "folder",
                        ext: "",
                        size: 0,
                        modified: null,
                        hidden
                    });
                }
                if (!entry.name.startsWith(".")) {
                    stack.push(fullPath);
                }
            } else if (entry.isFile()) {
                let size = 0;
                let modified = null;
                let mtimeMs = 0;
                try {
                    const st = fs.statSync(fullPath);
                    size = st.size;
                    modified = st.mtime.toISOString();
                    mtimeMs = st.mtimeMs;
                } catch {
                    continue;
                }

                const ext = getExtension(entry.name);
                const category = getCategory(entry.name, false);

                if (!hidden) {
                    stats.totalFiles++;
                    stats.totalSize += size;
                    if (category === "image") stats.images++;
                    else if (category === "video") stats.videos++;
                    else if (category === "audio") stats.audio++;
                    else if (category === "pdf" || category === "document" || category === "text" || category === "code") {
                        stats.documents++;
                    }
                }

                let subtitle = null;
                if (category === "video") {
                    const baseLower = getBaseNameNoExt(entry.name).toLowerCase();
                    if (entryNamesLower.has(`${baseLower}.vtt`)) {
                        subtitle = findMatchingSubtitle(fullPath);
                    } else if (entryNamesLower.has(`${baseLower}.srt`)) {
                        subtitle = findMatchingSubtitle(fullPath);
                    } else if (entryNamesLower.has(`${baseLower}.en.vtt`) || entryNamesLower.has(`${baseLower}.en.srt`)) {
                        subtitle = findMatchingSubtitle(fullPath);
                    }
                }

                items.push({
                    name: entry.name,
                    path: relPath,
                    folder: toRelUrlPath(dir),
                    type: "file",
                    category,
                    ext,
                    size,
                    modified,
                    mtimeMs,
                    hidden,
                    subtitle
                });
            }
        }
    }

    vaultIndexCache = { timestamp: now, items, stats };
    return vaultIndexCache;
}

/* =========================================
   WATCH PROGRESS SYNC (ACROSS LAN DEVICES)
========================================= */

let watchState = {};
try {
    if (fs.existsSync(WATCH_STATE_FILE)) {
        watchState = JSON.parse(fs.readFileSync(WATCH_STATE_FILE, "utf8")) || {};
    }
} catch {
    watchState = {};
}

let saveWatchTimer = null;
function scheduleSaveWatchState() {
    if (saveWatchTimer) return;
    saveWatchTimer = setTimeout(() => {
        saveWatchTimer = null;
        try {
            fs.writeFileSync(WATCH_STATE_FILE, JSON.stringify(watchState, null, 2), "utf8");
        } catch (err) {
            console.error("Failed to save watch state:", err.message);
        }
    }, 800);
}

app.get("/api/watch-progress", (req, res) => {
    const filePath = normalizeRelInput(req.query.path || "");
    if (filePath) {
        return res.json({ path: filePath, entry: watchState[filePath] || null });
    }
    res.json({ entries: watchState });
});

app.post("/api/watch-progress", (req, res) => {
    const filePath = normalizeRelInput(req.body?.path || "");
    const time = Number(req.body?.time);
    const duration = Number(req.body?.duration);

    if (!filePath || !Number.isFinite(time) || time < 0) {
        return res.status(400).json({ error: "Invalid progress payload" });
    }

    // If within last 15 seconds or > 96% complete, clear resume point (mark completed)
    if (Number.isFinite(duration) && duration > 30 && (time / duration > 0.96 || duration - time < 12)) {
        watchState[filePath] = {
            time: 0,
            duration,
            completed: true,
            updatedAt: Date.now()
        };
    } else if (time < 5) {
        delete watchState[filePath];
    } else {
        watchState[filePath] = {
            time: Math.floor(time),
            duration: Number.isFinite(duration) ? Math.floor(duration) : 0,
            completed: false,
            updatedAt: Date.now()
        };
    }

    scheduleSaveWatchState();
    res.json({ ok: true, entry: watchState[filePath] || null });
});

/* =========================================
   API: SERVER INFO & HEALTH
========================================= */

app.get("/api/info", (req, res) => {
    const refresh = req.query.refresh === "1";
    const index = buildVaultIndex(refresh);
    const urls = getLanUrls();
    const disk = getDiskInfo();

    res.json({
        name: "LANVault",
        version: "2.0.0",
        hostname: os.hostname(),
        port: PORT,
        rootName: path.basename(ROOT_FOLDER) || ROOT_FOLDER,
        rootExists: fs.existsSync(ROOT_FOLDER),
        urls,
        primaryUrl: urls.length > 0 ? urls[0].url : `http://localhost:${PORT}`,
        localhostUrl: `http://localhost:${PORT}`,
        disk,
        stats: index.stats,
        ffmpegAvailable,
        uptimeSeconds: Math.floor(process.uptime())
    });
});

/* =========================================
   API: DIRECTORY LISTING
========================================= */

app.get("/api/files", (req, res) => {
    try {
        const requestedPath = normalizeRelInput(req.query.path || "");
        const showHidden = req.query.showHidden === "1";
        const currentPath = resolveSafePath(requestedPath);

        if (!currentPath) {
            return res.status(403).json({ error: "Access denied" });
        }

        if (!fs.existsSync(currentPath)) {
            return res.status(404).json({ error: "Folder not found" });
        }

        const dirStats = fs.statSync(currentPath);
        if (!dirStats.isDirectory()) {
            return res.status(400).json({ error: "Not a directory" });
        }

        const entries = fs.readdirSync(currentPath, { withFileTypes: true });
        const result = [];
        let hiddenCount = 0;

        for (const entry of entries) {
            const hidden = isHiddenEntry(entry.name);
            if (hidden) {
                hiddenCount++;
                if (!showHidden) continue;
            }

            const fullPath = path.join(currentPath, entry.name);
            const relPath = toRelUrlPath(fullPath);
            const isDir = entry.isDirectory();

            let size = 0;
            let modified = null;
            let itemCount = null;

            try {
                const st = fs.statSync(fullPath);
                modified = st.mtime.toISOString();
                if (!isDir) {
                    size = st.size;
                } else {
                    // Shallow visible count for folders
                    try {
                        const subEntries = fs.readdirSync(fullPath);
                        itemCount = showHidden
                            ? subEntries.length
                            : subEntries.filter((n) => !isHiddenEntry(n)).length;
                    } catch {
                        itemCount = null;
                    }
                }
            } catch {
                // Skip unreadable entries cleanly
                continue;
            }

            const category = getCategory(entry.name, isDir);
            const ext = isDir ? "" : getExtension(entry.name);
            const subtitle = category === "video" ? findMatchingSubtitle(fullPath) : null;
            const progress = category === "video" ? watchState[relPath] || null : null;

            result.push({
                name: entry.name,
                path: relPath,
                type: isDir ? "folder" : "file",
                category,
                ext,
                size,
                modified,
                itemCount,
                hidden,
                subtitle,
                progress
            });
        }

        const parentPath = requestedPath.includes("/")
            ? requestedPath.slice(0, requestedPath.lastIndexOf("/"))
            : "";

        res.json({
            currentPath: requestedPath,
            parentPath: requestedPath ? parentPath : null,
            breadcrumbs: buildBreadcrumbs(requestedPath),
            hiddenCount,
            items: result
        });
    } catch (error) {
        console.error("API /api/files error:", error);
        res.status(500).json({
            error: "Unable to read folder",
            details: error.message
        });
    }
});

/* =========================================
   API: RECURSIVE SEARCH
========================================= */

app.get("/api/search", (req, res) => {
    try {
        const query = String(req.query.q || "").trim().toLowerCase();
        const scope = normalizeRelInput(req.query.path || "");
        const categoryFilter = String(req.query.category || "").trim().toLowerCase();
        const showHidden = req.query.showHidden === "1";
        const limit = Math.min(Math.max(Number(req.query.limit) || 200, 1), 500);

        const index = buildVaultIndex();
        const scopePrefix = scope ? `${scope.toLowerCase()}/` : "";
        const matches = [];

        for (const item of index.items) {
            if (!showHidden && item.hidden) continue;
            if (scopePrefix) {
                const itemLower = item.path.toLowerCase();
                if (!itemLower.startsWith(scopePrefix)) continue;
            }
            if (categoryFilter && categoryFilter !== "all" && item.category !== categoryFilter) {
                continue;
            }
            if (query) {
                const hay = `${item.name} ${item.folder}`.toLowerCase();
                if (!hay.includes(query)) continue;
            }
            matches.push({
                ...item,
                progress: item.category === "video" ? watchState[item.path] || null : null
            });
            if (matches.length >= limit) break;
        }

        res.json({
            query,
            scope,
            total: matches.length,
            truncated: matches.length >= limit,
            items: matches
        });
    } catch (error) {
        console.error("API /api/search error:", error);
        res.status(500).json({ error: "Search failed", details: error.message });
    }
});

/* =========================================
   API: MEDIA LIBRARY (VIDEOS / PHOTOS / AUDIO / DOCS)
========================================= */

app.get("/api/media", (req, res) => {
    try {
        const type = String(req.query.type || "video").toLowerCase();
        const sort = String(req.query.sort || "newest").toLowerCase();
        const offset = Math.max(Number(req.query.offset) || 0, 0);
        const limit = Math.min(Math.max(Number(req.query.limit) || 120, 1), 1000);
        const index = buildVaultIndex();

        const allowed =
            type === "documents"
                ? new Set(["pdf", "document", "text", "code"])
                : type === "all"
                ? null
                : new Set([type]);

        const filtered = index.items.filter((item) => {
            if (item.type !== "file" || item.hidden) return false;
            if (!allowed) return true;
            return allowed.has(item.category);
        });

        if (sort === "name") {
            filtered.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
        } else if (sort === "size") {
            filtered.sort((a, b) => b.size - a.size);
        } else if (sort === "oldest") {
            filtered.sort((a, b) => (a.mtimeMs || 0) - (b.mtimeMs || 0));
        } else {
            filtered.sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0));
        }

        const total = filtered.length;
        const page = filtered.slice(offset, offset + limit).map((item) => ({
            ...item,
            progress: item.category === "video" ? watchState[item.path] || null : null
        }));

        // Also gather distinct parent folders for quick filtering chips
        const foldersMap = new Map();
        for (const item of filtered) {
            const key = item.folder || "/";
            foldersMap.set(key, (foldersMap.get(key) || 0) + 1);
        }
        const folders = Array.from(foldersMap.entries())
            .map(([pathKey, count]) => ({
                path: pathKey === "/" ? "" : pathKey,
                name: pathKey === "/" ? "Root" : pathKey.split("/").pop(),
                count
            }))
            .sort((a, b) => b.count - a.count)
            .slice(0, 20);

        res.json({
            type,
            total,
            offset,
            limit,
            folders,
            items: page
        });
    } catch (error) {
        console.error("API /api/media error:", error);
        res.status(500).json({ error: "Unable to load media library" });
    }
});

/* =========================================
   API: HIGH-PERFORMANCE RANGE STREAMING
   Handles video/audio seeking with HTTP 206,
   HEAD support, ETag, and instant stream cleanup
========================================= */

function safeStat(targetPath) {
    try {
        return fs.statSync(targetPath);
    } catch (err) {
        if (err.code === "ENOENT" || err.code === "ENOTDIR") return null;
        throw err;
    }
}

function handleStreamRequest(req, res) {
    try {
        const requestedPath = normalizeRelInput(req.query.path || "");
        const filePath = resolveSafePath(requestedPath);

        if (!filePath) {
            return res.status(403).send("Access denied");
        }
        let stats;
        try {
            stats = safeStat(filePath);
        } catch (err) {
            if (err.code === "EPERM" || err.code === "EACCES") {
                return res.status(403).send("Permission denied reading file");
            }
            throw err;
        }
        if (!stats) {
            return res.status(404).send("File not found");
        }
        if (!stats.isFile()) {
            return res.status(400).send("Not a file");
        }

        const totalSize = stats.size;
        const contentType = getMimeType(filePath);
        const etag = computeETag(stats);
        const lastModified = stats.mtime.toUTCString();
        const rangeHeader = req.headers.range;

        res.setHeader("Content-Type", contentType);
        res.setHeader("Accept-Ranges", "bytes");
        res.setHeader("ETag", etag);
        res.setHeader("Last-Modified", lastModified);
        res.setHeader("Cache-Control", "public, max-age=3600");
        res.setHeader("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(path.basename(filePath))}`);

        // Handle conditional cache hit when no Range header is sent
        if (!rangeHeader && (req.headers["if-none-match"] === etag)) {
            return res.status(304).end();
        }

        if (rangeHeader && totalSize > 0) {
            const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
            if (!match) {
                res.setHeader("Content-Range", `bytes */${totalSize}`);
                return res.status(416).send("Malformed Range header");
            }

            let start;
            let end;

            if (match[1] === "" && match[2] !== "") {
                // Suffix range: bytes=-500
                const suffixLen = parseInt(match[2], 10);
                if (Number.isNaN(suffixLen) || suffixLen <= 0) {
                    res.setHeader("Content-Range", `bytes */${totalSize}`);
                    return res.status(416).end();
                }
                start = Math.max(totalSize - suffixLen, 0);
                end = totalSize - 1;
            } else {
                start = parseInt(match[1], 10);
                if (Number.isNaN(start) || start < 0 || start >= totalSize) {
                    res.setHeader("Content-Range", `bytes */${totalSize}`);
                    return res.status(416).send("Requested range not satisfiable");
                }
                if (match[2] === "") {
                    // Cap open-ended video/audio chunk to 8 MB for ultra-responsive seeking on LAN
                    const isMedia = contentType.startsWith("video/") || contentType.startsWith("audio/");
                    end = isMedia
                        ? Math.min(start + MAX_RANGE_CHUNK - 1, totalSize - 1)
                        : totalSize - 1;
                } else {
                    end = Math.min(parseInt(match[2], 10), totalSize - 1);
                }
            }

            if (Number.isNaN(end) || end < start) {
                res.setHeader("Content-Range", `bytes */${totalSize}`);
                return res.status(416).end();
            }

            const chunkSize = end - start + 1;
            res.status(206);
            res.setHeader("Content-Range", `bytes ${start}-${end}/${totalSize}`);
            res.setHeader("Content-Length", chunkSize);

            if (req.method === "HEAD") {
                return res.end();
            }

            const stream = fs.createReadStream(filePath, {
                start,
                end,
                highWaterMark: 256 * 1024 // 256 KB read buffer for high LAN throughput
            });

            // Clean up file descriptor immediately if client seeks away or disconnects
            req.on("close", () => {
                if (!stream.destroyed) stream.destroy();
            });
            stream.on("error", (err) => {
                console.error("Stream error:", err.message);
                if (!res.headersSent) {
                    res.status(err.code === "EPERM" || err.code === "EACCES" ? 403 : 500).end("Stream error");
                } else {
                    res.end();
                }
            });

            return stream.pipe(res);
        }

        // Full response (images, PDFs, or clients without Range header)
        res.status(200);
        res.setHeader("Content-Length", totalSize);

        if (req.method === "HEAD") {
            return res.end();
        }

        const stream = fs.createReadStream(filePath, { highWaterMark: 256 * 1024 });
        req.on("close", () => {
            if (!stream.destroyed) stream.destroy();
        });
        stream.on("error", (err) => {
            console.error("Stream error:", err.message);
            if (!res.headersSent) {
                res.status(err.code === "EPERM" || err.code === "EACCES" ? 403 : 500).end("Stream error");
            } else {
                res.end();
            }
        });
        stream.pipe(res);
    } catch (error) {
        console.error("API stream error:", error);
        if (!res.headersSent) res.status(500).send("Unable to stream file");
    }
}

app.get("/api/stream", handleStreamRequest);
app.head("/api/stream", handleStreamRequest);
app.get("/api/view", handleStreamRequest);
app.head("/api/view", handleStreamRequest);

/* =========================================
   API: SUBTITLES (.VTT & ON-THE-FLY .SRT -> .VTT)
========================================= */

app.get("/api/subtitle", (req, res) => {
    try {
        const requestedPath = normalizeRelInput(req.query.path || "");
        const filePath = resolveSafePath(requestedPath);

        if (!filePath || !fs.existsSync(filePath)) {
            return res.status(404).send("Subtitle not found");
        }
        const stats = fs.statSync(filePath);
        if (!stats.isFile()) {
            return res.status(400).send("Not a file");
        }

        const ext = getExtension(filePath);
        res.setHeader("Content-Type", "text/vtt; charset=utf-8");
        res.setHeader("Cache-Control", "public, max-age=3600");

        let content = fs.readFileSync(filePath, "utf8");
        if (ext === "srt") {
            // Convert SRT to WebVTT cleanly
            content = content
                .replace(/^\uFEFF/, "")
                .replace(/\r\n/g, "\n")
                .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2");
            content = `WEBVTT\n\n${content}`;
        }
        res.send(content);
    } catch (error) {
        console.error("Subtitle error:", error);
        res.status(500).send("Unable to load subtitle");
    }
});

/* =========================================
   API: TEXT / CODE PREVIEW
========================================= */

app.get("/api/text", (req, res) => {
    try {
        const requestedPath = normalizeRelInput(req.query.path || "");
        const filePath = resolveSafePath(requestedPath);

        if (!filePath) return res.status(403).json({ error: "Access denied" });
        if (!fs.existsSync(filePath)) return res.status(404).json({ error: "File not found" });

        const stats = fs.statSync(filePath);
        if (!stats.isFile()) return res.status(400).json({ error: "Not a file" });

        const truncated = stats.size > MAX_TEXT_PREVIEW_BYTES;
        const readLength = Math.min(stats.size, MAX_TEXT_PREVIEW_BYTES);
        const buf = Buffer.alloc(readLength);
        const fd = fs.openSync(filePath, "r");
        try {
            fs.readSync(fd, buf, 0, readLength, 0);
        } finally {
            fs.closeSync(fd);
        }

        const content = buf.toString("utf8");
        res.json({
            name: path.basename(filePath),
            path: toRelUrlPath(filePath),
            ext: getExtension(filePath),
            size: stats.size,
            truncated,
            lines: content.split("\n").length,
            content
        });
    } catch (error) {
        console.error("API /api/text error:", error);
        res.status(500).json({ error: "Unable to read file" });
    }
});

/* =========================================
   API: DOWNLOAD
========================================= */

app.get("/api/download", (req, res) => {
    try {
        const requestedPath = normalizeRelInput(req.query.path || "");
        const filePath = resolveSafePath(requestedPath);

        if (!filePath) return res.status(403).send("Access denied");
        if (!fs.existsSync(filePath)) return res.status(404).send("File not found");

        const stats = fs.statSync(filePath);
        if (!stats.isFile()) return res.status(400).send("Not a file");

        res.download(filePath, path.basename(filePath), (err) => {
            if (err && !res.headersSent) {
                console.error("Download error:", err.message);
                res.status(500).send("Download failed");
            }
        });
    } catch (error) {
        console.error("API /api/download error:", error);
        if (!res.headersSent) res.status(500).send("Unable to download file");
    }
});

/* =========================================
   API: STREAMING FILE UPLOAD (ZERO RAM BLOAT)
   Supports multi-GB uploads across LAN
========================================= */

app.put("/api/upload", (req, res) => {
    const dirRel = normalizeRelInput(req.query.path || "");
    const rawName = req.query.name || req.headers["x-filename"] || "";
    let decodedName = String(rawName);
    try {
        decodedName = decodeURIComponent(decodedName);
    } catch {
        // Keep raw if not URI-encoded
    }

    const safeName = sanitizeFileName(decodedName);
    if (!safeName) {
        return res.status(400).json({ error: "Invalid filename" });
    }

    const targetDir = resolveSafePath(dirRel);
    if (!targetDir) {
        return res.status(403).json({ error: "Access denied" });
    }
    if (!fs.existsSync(targetDir) || !fs.statSync(targetDir).isDirectory()) {
        return res.status(404).json({ error: "Destination folder not found" });
    }

    const overwrite = req.query.overwrite === "1";
    const { target, finalName } = overwrite
        ? { target: path.join(targetDir, safeName), finalName: safeName }
        : getUniqueFilePath(targetDir, safeName);

    if (!isInsideRoot(target)) {
        return res.status(403).json({ error: "Access denied" });
    }

    const writeStream = fs.createWriteStream(target);
    let aborted = false;
    let bytesWritten = 0;

    const cleanup = () => {
        if (!writeStream.destroyed) writeStream.destroy();
        try {
            if (fs.existsSync(target)) fs.unlinkSync(target);
        } catch {
            // Ignore cleanup failure
        }
    };

    req.on("data", (chunk) => {
        bytesWritten += chunk.length;
    });

    req.on("aborted", () => {
        aborted = true;
        cleanup();
    });

    writeStream.on("error", (err) => {
        aborted = true;
        cleanup();
        console.error("Upload write error:", err.message);
        if (!res.headersSent) {
            res.status(500).json({ error: "Upload failed", details: err.message });
        }
    });

    writeStream.on("finish", () => {
        if (aborted) return;
        invalidateCache();
        res.status(201).json({
            ok: true,
            name: finalName,
            path: toRelUrlPath(target),
            size: bytesWritten
        });
    });

    req.pipe(writeStream);
});

/* =========================================
   API: FILE MANAGEMENT (MKDIR, RENAME, DELETE)
========================================= */

app.post("/api/mkdir", (req, res) => {
    try {
        const parentRel = normalizeRelInput(req.body?.path || "");
        const folderName = sanitizeFileName(String(req.body?.name || ""));

        if (!folderName) {
            return res.status(400).json({ error: "Please enter a valid folder name" });
        }

        const parentDir = resolveSafePath(parentRel);
        if (!parentDir) return res.status(403).json({ error: "Access denied" });
        if (!fs.existsSync(parentDir) || !fs.statSync(parentDir).isDirectory()) {
            return res.status(404).json({ error: "Parent folder not found" });
        }

        const newDir = path.join(parentDir, folderName);
        if (!isInsideRoot(newDir)) return res.status(403).json({ error: "Access denied" });
        if (fs.existsSync(newDir)) {
            return res.status(409).json({ error: "A file or folder with that name already exists" });
        }

        fs.mkdirSync(newDir);
        invalidateCache();

        res.status(201).json({
            ok: true,
            name: folderName,
            path: toRelUrlPath(newDir)
        });
    } catch (error) {
        console.error("API /api/mkdir error:", error);
        res.status(500).json({ error: "Unable to create folder", details: error.message });
    }
});

app.post("/api/rename", (req, res) => {
    try {
        const targetRel = normalizeRelInput(req.body?.path || "");
        const newName = sanitizeFileName(String(req.body?.newName || ""));

        if (!targetRel) return res.status(400).json({ error: "Cannot rename root folder" });
        if (!newName) return res.status(400).json({ error: "Invalid name" });

        const oldPath = resolveSafePath(targetRel);
        if (!oldPath) return res.status(403).json({ error: "Access denied" });
        if (!fs.existsSync(oldPath)) return res.status(404).json({ error: "Item not found" });

        const newPath = path.join(path.dirname(oldPath), newName);
        if (!isInsideRoot(newPath)) return res.status(403).json({ error: "Access denied" });

        const isCaseOnlyRename = IS_WIN && oldPath.toLowerCase() === newPath.toLowerCase() && oldPath !== newPath;
        if (!isCaseOnlyRename && fs.existsSync(newPath)) {
            return res.status(409).json({ error: "An item with that name already exists" });
        }

        fs.renameSync(oldPath, newPath);
        const newRel = toRelUrlPath(newPath);

        // Migrate watch progress if video renamed
        if (watchState[targetRel]) {
            watchState[newRel] = watchState[targetRel];
            delete watchState[targetRel];
            scheduleSaveWatchState();
        }

        invalidateCache();
        res.json({ ok: true, name: newName, path: newRel });
    } catch (error) {
        console.error("API /api/rename error:", error);
        res.status(500).json({ error: "Unable to rename item", details: error.message });
    }
});

app.delete("/api/delete", (req, res) => {
    try {
        const targetRel = normalizeRelInput(req.query.path || "");
        if (!targetRel) return res.status(400).json({ error: "Cannot delete root folder" });

        const targetPath = resolveSafePath(targetRel);
        if (!targetPath) return res.status(403).json({ error: "Access denied" });
        const targetNorm = IS_WIN ? path.resolve(targetPath).toLowerCase() : path.resolve(targetPath);
        if (targetNorm === ROOT_NORMALIZED) {
            return res.status(403).json({ error: "Cannot delete root folder" });
        }
        if (!fs.existsSync(targetPath)) return res.status(404).json({ error: "Item not found" });

        fs.rmSync(targetPath, { recursive: true, force: true });
        if (watchState[targetRel]) {
            delete watchState[targetRel];
            scheduleSaveWatchState();
        }
        invalidateCache();
        res.json({ ok: true });
    } catch (error) {
        console.error("API /api/delete error:", error);
        res.status(500).json({ error: "Unable to delete item", details: error.message });
    }
});

/* =========================================
   START SERVER
========================================= */

app.listen(PORT, HOST, () => {
    const urls = getLanUrls();
    console.log("================================================");
    console.log("              LANVault v2.0                     ");
    console.log("================================================");
    console.log(`Platform      : ${process.platform}`);
    console.log(`Shared folder : ${ROOT_FOLDER}`);
    console.log(`Exists        : ${fs.existsSync(ROOT_FOLDER) ? "Yes" : "NO (check permissions or SHARED_DIR)"}`);
    console.log(`FFmpeg        : ${ffmpegAvailable ? "Available" : "Not found (direct streaming active)"}`);
    console.log(`Local URL     : http://localhost:${PORT}`);
    if (urls.length > 0) {
        console.log("LAN URLs      :");
        for (const u of urls) {
            console.log(`  -> ${u.url}  (${u.name})`);
        }
    } else {
        console.log("LAN URLs      : None detected (check Wi-Fi/Ethernet)");
    }
    console.log("================================================");

    // Warm the vault index asynchronously after startup
    setTimeout(() => {
        try {
            const idx = buildVaultIndex(true);
            console.log(
                `Indexed ${idx.stats.totalFiles} files (${idx.stats.images} photos, ${idx.stats.videos} videos) across ${idx.stats.totalFolders} folders.`
            );
        } catch (err) {
            console.error("Index warmup error:", err.message);
        }
    }, 100);
});
