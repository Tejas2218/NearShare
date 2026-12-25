(() => {
    "use strict";

    /* =========================================
       STATE & CONSTANTS
    ========================================= */
    const PAGE_SIZE = 120;
    const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
    const FIT_MODES = [
        { cls: "", label: "Fit" },
        { cls: "fit-cover", label: "Crop" },
        { cls: "fit-fill", label: "Stretch" }
    ];

    const state = {
        tab: "files", // files | video | image | audio | documents
        currentPath: "",
        parentPath: null,
        searchQuery: "",
        mediaFolderFilter: "",
        sortBy: localStorage.getItem("lv_sort") || "name",
        layout: localStorage.getItem("lv_layout") || "grid",
        showHidden: localStorage.getItem("lv_hidden") === "1",
        items: [],
        displayedCount: PAGE_SIZE,
        mediaTotal: 0,
        mediaFolders: [],
        serverInfo: null,

        // Gallery state
        galleryItems: [],
        galleryIndex: 0,
        imgZoom: 1,
        imgRotate: 0,
        imgPanX: 0,
        imgPanY: 0,
        slideshowTimer: null,

        // Video player state
        videoPlaylist: [],
        videoIndex: -1,
        currentVideo: null,
        videoFitIdx: 0,
        showRemainingTime: false,
        idleTimer: null,
        progressSaveTimer: null,
        subObjectUrl: null,
        subtitlesEnabled: false,
        isSeeking: false,

        // Audio player state
        audioPlaylist: [],
        audioIndex: -1,

        // History / mobile back button state
        isRestoringHistory: false,
        historyDepth: 0
    };

    /* =========================================
       HISTORY API (PHONE BACK BUTTON SUPPORT)
    ========================================= */
    function buildViewState() {
        return {
            tab: state.tab,
            path: state.currentPath,
            mediaFolderFilter: state.mediaFolderFilter,
            searchQuery: state.searchQuery,
            overlay: null
        };
    }

    function buildViewHash(v) {
        const params = new URLSearchParams();
        if (v.tab && v.tab !== "files") params.set("tab", v.tab);
        if (v.tab === "files" && v.path) params.set("path", v.path);
        if (v.tab !== "files" && v.mediaFolderFilter) params.set("folder", v.mediaFolderFilter);
        if (v.searchQuery) params.set("q", v.searchQuery);
        const qs = params.toString();
        return qs ? `#${qs}` : "#";
    }

    function parseHashState() {
        const raw = window.location.hash.replace(/^#/, "");
        const params = new URLSearchParams(raw);
        const tab = params.get("tab") || "files";
        const validTabs = new Set(["files", "video", "image", "audio", "documents"]);
        return {
            tab: validTabs.has(tab) ? tab : "files",
            path: params.get("path") || "",
            mediaFolderFilter: params.get("folder") || "",
            searchQuery: params.get("q") || "",
            overlay: null
        };
    }

    function isSameView(a, b) {
        if (!a || !b) return false;
        return (
            a.tab === b.tab &&
            (a.path || "") === (b.path || "") &&
            (a.mediaFolderFilter || "") === (b.mediaFolderFilter || "") &&
            (a.searchQuery || "") === (b.searchQuery || "")
        );
    }

    function pushViewHistory({ replace = false } = {}) {
        if (state.isRestoringHistory) return;
        const next = buildViewState();
        const cur = window.history.state;
        if (!replace && cur && !cur.overlay && isSameView(cur, next)) return;

        const hash = buildViewHash(next);
        if (replace) {
            window.history.replaceState({ ...next, depth: cur?.depth ?? state.historyDepth }, "", hash);
        } else {
            state.historyDepth = (cur?.depth ?? state.historyDepth) + 1;
            window.history.pushState({ ...next, depth: state.historyDepth }, "", hash);
        }
    }

    function pushOverlayHistory(overlayName, { replace = false } = {}) {
        if (state.isRestoringHistory) return;
        const base = buildViewState();
        const cur = window.history.state;
        const hash = window.location.hash || buildViewHash(base);

        if (replace) {
            window.history.replaceState({ ...base, overlay: overlayName, depth: cur?.depth ?? state.historyDepth }, "", hash);
        } else {
            if (cur?.overlay === overlayName) return;
            state.historyDepth = (cur?.depth ?? state.historyDepth) + 1;
            window.history.pushState({ ...base, overlay: overlayName, depth: state.historyDepth }, "", hash);
        }
    }

    function popOverlayOrRun(overlayName, fallbackFn) {
        if (!state.isRestoringHistory && window.history.state?.overlay === overlayName) {
            window.history.back();
        } else {
            fallbackFn();
        }
    }

    /* =========================================
       DOM REFERENCES
    ========================================= */
    const $ = (id) => document.getElementById(id);

    const els = {
        sidebar: $("sidebar"),
        sidebarBackdrop: $("sidebarBackdrop"),
        menuBtn: $("menuBtn"),
        sidebarHostLabel: $("sidebarHostLabel"),
        storagePercent: $("storagePercent"),
        storageBarFill: $("storageBarFill"),
        storageMeta: $("storageMeta"),
        countFiles: $("countFiles"),
        countVideos: $("countVideos"),
        countImages: $("countImages"),
        countAudio: $("countAudio"),
        countDocs: $("countDocs"),
        topIpText: $("topIpText"),

        searchBox: $("searchBox"),
        clearSearchBtn: $("clearSearchBtn"),
        uploadBtn: $("uploadBtn"),
        fileUploadInput: $("fileUploadInput"),
        newFolderBtn: $("newFolderBtn"),
        topConnectBtn: $("topConnectBtn"),
        sidebarConnectBtn: $("sidebarConnectBtn"),

        backBtn: $("backBtn"),
        breadcrumb: $("breadcrumb"),
        sortSelect: $("sortSelect"),
        hiddenToggleBtn: $("hiddenToggleBtn"),
        gridViewBtn: $("gridViewBtn"),
        listViewBtn: $("listViewBtn"),
        refreshBtn: $("refreshBtn"),
        filterChips: $("filterChips"),
        summaryBar: $("summaryBar"),
        fileContainer: $("fileContainer"),
        loadMoreWrap: $("loadMoreWrap"),
        loadMoreBtn: $("loadMoreBtn"),

        dropOverlay: $("dropOverlay"),
        dropTargetLabel: $("dropTargetLabel"),
        uploadPanel: $("uploadPanel"),
        uploadPanelTitle: $("uploadPanelTitle"),
        uploadList: $("uploadList"),
        closeUploadPanel: $("closeUploadPanel"),

        // Audio
        audioDock: $("audioDock"),
        audioEl: $("audioEl"),
        audioTitle: $("audioTitle"),
        audioSub: $("audioSub"),
        audioPrevBtn: $("audioPrevBtn"),
        audioPlayBtn: $("audioPlayBtn"),
        audioNextBtn: $("audioNextBtn"),
        audioLoopBtn: $("audioLoopBtn"),
        audioCurrent: $("audioCurrent"),
        audioDuration: $("audioDuration"),
        audioSeek: $("audioSeek"),
        audioVolume: $("audioVolume"),
        audioDownload: $("audioDownload"),
        audioCloseBtn: $("audioCloseBtn"),

        // Video player
        videoModal: $("videoModal"),
        playerShell: $("playerShell"),
        videoStage: $("videoStage"),
        videoEl: $("videoEl"),
        videoTitle: $("videoTitle"),
        videoMeta: $("videoMeta"),
        closeVideoBtn: $("closeVideoBtn"),
        copyStreamUrlBtn: $("copyStreamUrlBtn"),
        videoDownloadBtn: $("videoDownloadBtn"),
        togglePlaylistBtn: $("togglePlaylistBtn"),
        shortcutsBtn: $("shortcutsBtn"),
        shortcutsPopover: $("shortcutsPopover"),
        closeShortcutsBtn: $("closeShortcutsBtn"),
        videoSpinner: $("videoSpinner"),
        videoHudBadge: $("videoHudBadge"),
        tapZoneLeft: $("tapZoneLeft"),
        tapZoneRight: $("tapZoneRight"),
        resumeBanner: $("resumeBanner"),
        resumeText: $("resumeText"),
        resumeYesBtn: $("resumeYesBtn"),
        resumeNoBtn: $("resumeNoBtn"),
        videoErrorOverlay: $("videoErrorOverlay"),
        errCopyUrlBtn: $("errCopyUrlBtn"),
        errVlcDeepLink: $("errVlcDeepLink"),
        errDownloadBtn: $("errDownloadBtn"),
        playlistDrawer: $("playlistDrawer"),
        playlistCount: $("playlistCount"),
        playlistItems: $("playlistItems"),
        autoplayNextToggle: $("autoplayNextToggle"),
        seekBar: $("seekBar"),
        seekTooltip: $("seekTooltip"),
        seekBuffered: $("seekBuffered"),
        seekPlayed: $("seekPlayed"),
        seekThumb: $("seekThumb"),
        vidPrevBtn: $("vidPrevBtn"),
        vidPlayBtn: $("vidPlayBtn"),
        playIcon: $("playIcon"),
        pauseIcon: $("pauseIcon"),
        vidNextBtn: $("vidNextBtn"),
        vidSkipBackBtn: $("vidSkipBackBtn"),
        vidSkipFwdBtn: $("vidSkipFwdBtn"),
        vidMuteBtn: $("vidMuteBtn"),
        volHighIcon: $("volHighIcon"),
        volMuteIcon: $("volMuteIcon"),
        vidVolume: $("vidVolume"),
        timeDisplay: $("timeDisplay"),
        vidSubBtn: $("vidSubBtn"),
        subFileInput: $("subFileInput"),
        vidSpeedBtn: $("vidSpeedBtn"),
        speedMenu: $("speedMenu"),
        vidFitBtn: $("vidFitBtn"),
        vidLoopBtn: $("vidLoopBtn"),
        vidPipBtn: $("vidPipBtn"),
        vidFullscreenBtn: $("vidFullscreenBtn"),
        fsEnterIcon: $("fsEnterIcon"),
        fsExitIcon: $("fsExitIcon"),

        // Image gallery
        imageModal: $("imageModal"),
        imgName: $("imgName"),
        imgCounter: $("imgCounter"),
        imgZoomOutBtn: $("imgZoomOutBtn"),
        imgZoomResetBtn: $("imgZoomResetBtn"),
        imgZoomInBtn: $("imgZoomInBtn"),
        imgRotateBtn: $("imgRotateBtn"),
        imgSlideshowBtn: $("imgSlideshowBtn"),
        imgDownloadBtn: $("imgDownloadBtn"),
        closeImageBtn: $("closeImageBtn"),
        prevImageBtn: $("prevImageBtn"),
        nextImageBtn: $("nextImageBtn"),
        imgStage: $("imgStage"),
        viewerImage: $("viewerImage"),
        thumbStrip: $("thumbStrip"),

        // Doc viewer
        docModal: $("docModal"),
        docName: $("docName"),
        docMeta: $("docMeta"),
        docWrapBtn: $("docWrapBtn"),
        docCopyBtn: $("docCopyBtn"),
        docOpenTabBtn: $("docOpenTabBtn"),
        docDownloadBtn: $("docDownloadBtn"),
        closeDocBtn: $("closeDocBtn"),
        docBody: $("docBody"),

        // Connect modal
        connectModal: $("connectModal"),
        closeConnectBtn: $("closeConnectBtn"),
        lanUrlList: $("lanUrlList"),
        connectServerMeta: $("connectServerMeta"),

        // Prompt modal
        promptModal: $("promptModal"),
        promptTitle: $("promptTitle"),
        promptMessage: $("promptMessage"),
        promptInput: $("promptInput"),
        promptForm: $("promptForm"),
        promptCancelBtn: $("promptCancelBtn"),
        promptConfirmBtn: $("promptConfirmBtn"),
        closePromptBtn: $("closePromptBtn"),

        toastStack: $("toastStack")
    };

    /* =========================================
       UTILITIES
    ========================================= */
    function escapeHtml(str) {
        return String(str ?? "").replace(/[&<>"']/g, (ch) => {
            switch (ch) {
                case "&": return "&amp;";
                case "<": return "&lt;";
                case ">": return "&gt;";
                case '"': return "&quot;";
                case "'": return "&#39;";
                default: return ch;
            }
        });
    }

    function formatBytes(bytes) {
        if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
        const units = ["B", "KB", "MB", "GB", "TB"];
        const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
        const val = bytes / Math.pow(1024, i);
        return `${val >= 100 || i === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[i]}`;
    }

    function formatDate(iso) {
        if (!iso) return "";
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return "";
        return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
    }

    function formatTime(sec) {
        if (!Number.isFinite(sec) || sec < 0) return "0:00";
        const total = Math.floor(sec);
        const h = Math.floor(total / 3600);
        const m = Math.floor((total % 3600) / 60);
        const s = total % 60;
        if (h > 0) {
            return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
        }
        return `${m}:${String(s).padStart(2, "0")}`;
    }

    function streamUrl(relPath) {
        return `/api/stream?path=${encodeURIComponent(relPath)}`;
    }

    function absoluteStreamUrl(relPath) {
        const origin = state.serverInfo?.primaryUrl || window.location.origin;
        return `${origin}${streamUrl(relPath)}`;
    }

    function downloadUrl(relPath) {
        return `/api/download?path=${encodeURIComponent(relPath)}`;
    }

    function toast(message, type = "info", duration = 2600) {
        const el = document.createElement("div");
        el.className = `toast ${type}`;
        el.textContent = message;
        els.toastStack.appendChild(el);
        setTimeout(() => {
            el.style.opacity = "0";
            el.style.transition = "opacity 0.25s";
            setTimeout(() => el.remove(), 260);
        }, duration);
    }

    async function copyText(text, label = "Copied to clipboard") {
        try {
            if (navigator.clipboard && window.isSecureContext) {
                await navigator.clipboard.writeText(text);
            } else {
                const ta = document.createElement("textarea");
                ta.value = text;
                ta.style.position = "fixed";
                ta.style.opacity = "0";
                document.body.appendChild(ta);
                ta.select();
                document.execCommand("copy");
                ta.remove();
            }
            toast(label, "success");
        } catch {
            toast("Unable to copy — select and copy manually", "error");
        }
    }

    function getCategoryGlyph(category) {
        switch (category) {
            case "audio": return "🎵";
            case "pdf": return "📕";
            case "code": return "💻";
            case "text": return "📝";
            case "document": return "📄";
            case "archive": return "📦";
            default: return "📎";
        }
    }

    /* =========================================
       SERVER INFO & STATS
    ========================================= */
    async function loadServerInfo(refresh = false) {
        try {
            const res = await fetch(`/api/info${refresh ? "?refresh=1" : ""}`);
            const info = await res.json();
            state.serverInfo = info;

            els.sidebarHostLabel.textContent = info.hostname || "LAN Online";
            if (info.urls?.length > 0) {
                els.topIpText.textContent = info.urls[0].address + ":" + info.port;
            } else {
                els.topIpText.textContent = `localhost:${info.port}`;
            }

            if (info.stats) {
                els.countFiles.textContent = info.stats.totalFiles;
                els.countVideos.textContent = info.stats.videos;
                els.countImages.textContent = info.stats.images;
                els.countAudio.textContent = info.stats.audio;
                els.countDocs.textContent = info.stats.documents;
            }

            if (info.disk && info.disk.total > 0) {
                const pct = Math.min(100, Math.round((info.disk.used / info.disk.total) * 100));
                els.storagePercent.textContent = `${pct}%`;
                els.storageBarFill.style.width = `${pct}%`;
                els.storageMeta.textContent = `${formatBytes(info.disk.free)} free of ${formatBytes(info.disk.total)}`;
            } else if (info.stats) {
                els.storageMeta.textContent = `Vault size: ${formatBytes(info.stats.totalSize)}`;
            }
        } catch {
            els.sidebarHostLabel.textContent = "Reconnecting…";
        }
    }

    /* =========================================
       DATA LOADING: FILES / MEDIA / SEARCH
    ========================================= */
    function showSkeletons(count = 10) {
        els.fileContainer.className = state.layout === "list" ? "file-list" : "file-grid";
        els.fileContainer.innerHTML = Array.from({ length: count })
            .map(() => `<div class="skeleton"></div>`)
            .join("");
        els.loadMoreWrap.classList.add("hidden");
    }

    function applySort(list) {
        const copy = [...list];
        copy.sort((a, b) => {
            if (a.type === "folder" && b.type !== "folder") return -1;
            if (a.type !== "folder" && b.type === "folder") return 1;

            switch (state.sortBy) {
                case "newest":
                    return new Date(b.modified || 0) - new Date(a.modified || 0);
                case "oldest":
                    return new Date(a.modified || 0) - new Date(b.modified || 0);
                case "size":
                    return (b.size || 0) - (a.size || 0);
                default:
                    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
            }
        });
        return copy;
    }

    async function loadCurrentView() {
        if (state.searchQuery) {
            return runSearch(state.searchQuery);
        }
        if (state.tab === "files") {
            return loadFolder(state.currentPath);
        }
        return loadMediaLibrary(state.tab);
    }

    async function loadFolder(relPath = "") {
        showSkeletons(8);
        els.filterChips.classList.add("hidden");

        try {
            const params = new URLSearchParams({
                path: relPath,
                showHidden: state.showHidden ? "1" : "0"
            });
            const res = await fetch(`/api/files?${params}`);
            const data = await res.json();

            if (!res.ok) {
                renderError(data.error || "Unable to open folder");
                return;
            }

            state.currentPath = data.currentPath || "";
            state.parentPath = data.parentPath;
            state.items = applySort(data.items || []);
            state.displayedCount = PAGE_SIZE;

            els.backBtn.disabled = state.parentPath === null;
            renderBreadcrumb(data.breadcrumbs || []);

            const folderCount = state.items.filter((i) => i.type === "folder").length;
            const fileCount = state.items.length - folderCount;
            els.summaryBar.classList.remove("hidden");
            const hiddenNote = data.hiddenCount > 0 && !state.showHidden ? ` • ${data.hiddenCount} hidden` : "";
            els.summaryBar.textContent = `${folderCount} folder${folderCount === 1 ? "" : "s"}, ${fileCount} file${fileCount === 1 ? "" : "s"}${hiddenNote}`;

            renderItems();
        } catch (err) {
            renderError(`Server connection failed: ${err.message}`);
        }
    }

    async function loadMediaLibrary(type) {
        showSkeletons(12);
        els.backBtn.disabled = true;

        try {
            const params = new URLSearchParams({
                type,
                sort: state.sortBy,
                offset: "0",
                limit: "1000"
            });
            const res = await fetch(`/api/media?${params}`);
            const data = await res.json();

            if (!res.ok) {
                renderError(data.error || "Unable to load media");
                return;
            }

            state.mediaFolders = data.folders || [];
            let list = data.items || [];
            if (state.mediaFolderFilter) {
                list = list.filter((item) => item.folder === state.mediaFolderFilter);
            }
            state.items = list;
            state.mediaTotal = list.length;
            state.displayedCount = PAGE_SIZE;

            const labels = {
                video: "Videos & Movies",
                image: "Photo Gallery",
                audio: "Music Library",
                documents: "Documents & Code"
            };
            els.breadcrumb.innerHTML = `<span class="crumb-btn current">${escapeHtml(labels[type] || "Library")}</span>`;
            renderMediaChips(state.mediaFolders);

            els.summaryBar.classList.remove("hidden");
            els.summaryBar.textContent = `${state.items.length} item${state.items.length === 1 ? "" : "s"}${state.mediaFolderFilter ? ` in ${state.mediaFolderFilter}` : " across vault"}`;

            renderItems({ showFolderHint: true });
        } catch (err) {
            renderError(`Unable to load library: ${err.message}`);
        }
    }

    async function runSearch(query) {
        showSkeletons(8);
        els.filterChips.classList.add("hidden");
        els.backBtn.disabled = false;

        try {
            const params = new URLSearchParams({
                q: query,
                showHidden: state.showHidden ? "1" : "0",
                limit: "300"
            });
            if (state.tab !== "files" && state.tab !== "documents") {
                params.set("category", state.tab);
            }
            const res = await fetch(`/api/search?${params}`);
            const data = await res.json();

            state.items = applySort(data.items || []);
            state.displayedCount = PAGE_SIZE;

            els.breadcrumb.innerHTML = `<span class="crumb-btn current">Search: "${escapeHtml(query)}"</span>`;
            els.summaryBar.classList.remove("hidden");
            els.summaryBar.textContent = `${data.total}${data.truncated ? "+" : ""} result${data.total === 1 ? "" : "s"} found`;

            renderItems({ showFolderHint: true });
        } catch (err) {
            renderError(`Search failed: ${err.message}`);
        }
    }

    function renderBreadcrumb(crumbs) {
        let html = `<button class="crumb-btn ${crumbs.length === 0 ? "current" : ""}" data-path="" type="button">🏠 Vault</button>`;
        crumbs.forEach((crumb, idx) => {
            const isLast = idx === crumbs.length - 1;
            html += `<span class="crumb-sep">/</span>`;
            html += `<button class="crumb-btn ${isLast ? "current" : ""}" data-path="${escapeHtml(crumb.path)}" type="button">${escapeHtml(crumb.name)}</button>`;
        });
        els.breadcrumb.innerHTML = html;

        els.breadcrumb.querySelectorAll(".crumb-btn").forEach((btn) => {
            btn.addEventListener("click", () => {
                clearSearchSilent();
                state.tab = "files";
                state.currentPath = btn.dataset.path;
                updateActiveTabUI();
                pushViewHistory();
                loadFolder(btn.dataset.path);
            });
        });
    }

    function renderMediaChips(folders) {
        if (!folders || folders.length <= 1) {
            els.filterChips.classList.add("hidden");
            return;
        }
        els.filterChips.classList.remove("hidden");
        let html = `<button class="chip ${!state.mediaFolderFilter ? "active" : ""}" data-folder="" type="button">All folders</button>`;
        folders.forEach((f) => {
            const active = state.mediaFolderFilter === f.path ? "active" : "";
            html += `<button class="chip ${active}" data-folder="${escapeHtml(f.path)}" type="button">${escapeHtml(f.name)} (${f.count})</button>`;
        });
        els.filterChips.innerHTML = html;
        els.filterChips.querySelectorAll(".chip").forEach((chip) => {
            chip.addEventListener("click", () => {
                state.mediaFolderFilter = chip.dataset.folder;
                pushViewHistory();
                loadMediaLibrary(state.tab);
            });
        });
    }

    function renderError(message) {
        els.fileContainer.className = "file-grid";
        els.fileContainer.innerHTML = `
            <div class="empty-state">
                <div class="empty-icon">⚠️</div>
                <h3>Something went wrong</h3>
                <p>${escapeHtml(message)}</p>
            </div>
        `;
        els.loadMoreWrap.classList.add("hidden");
    }

    function renderItems({ showFolderHint = false } = {}) {
        els.fileContainer.className = state.layout === "list" ? "file-list" : "file-grid";

        if (state.items.length === 0) {
            els.fileContainer.innerHTML = `
                <div class="empty-state">
                    <div class="empty-icon">${state.searchQuery ? "🔍" : "📂"}</div>
                    <h3>${state.searchQuery ? "No matching files found" : "This folder is empty"}</h3>
                    <p>${state.searchQuery ? "Try a different keyword or clear the search box." : "Drag and drop files here or click Upload to share data across your LAN."}</p>
                </div>
            `;
            els.loadMoreWrap.classList.add("hidden");
            return;
        }

        const slice = state.items.slice(0, state.displayedCount);
        const frag = document.createDocumentFragment();

        slice.forEach((item) => {
            const card = document.createElement("div");
            card.className = "file-card";
            card.dataset.path = item.path;

            if (item.type === "folder") {
                const countText = item.itemCount !== null && item.itemCount !== undefined
                    ? `${item.itemCount} item${item.itemCount === 1 ? "" : "s"}`
                    : "Folder";

                card.innerHTML = `
                    <div class="card-preview">
                        <svg class="card-glyph folder-svg" viewBox="0 0 24 24" fill="currentColor">
                            <path d="M10 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z"/>
                        </svg>
                    </div>
                    <div class="card-body">
                        <div class="card-name" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</div>
                        <div class="card-meta">
                            <span>${escapeHtml(countText)}</span>
                            <span>${escapeHtml(formatDate(item.modified))}</span>
                        </div>
                    </div>
                    <div class="card-actions">
                        <button class="mini-btn primary act-open" type="button">Open</button>
                        <span class="spacer"></span>
                        <button class="mini-btn act-rename" type="button" title="Rename">✎</button>
                        <button class="mini-btn danger act-delete" type="button" title="Delete">🗑</button>
                    </div>
                `;

                card.addEventListener("click", (e) => {
                    if (e.target.closest(".act-rename") || e.target.closest(".act-delete")) return;
                    clearSearchSilent();
                    state.tab = "files";
                    state.currentPath = item.path;
                    updateActiveTabUI();
                    pushViewHistory();
                    loadFolder(item.path);
                });
            } else {
                const isVideo = item.category === "video";
                const isImage = item.category === "image";
                const isAudio = item.category === "audio";
                const isDoc = item.category === "pdf" || item.category === "code" || item.category === "text";

                let previewHtml = "";
                if (isImage) {
                    previewHtml = `
                        <img src="${streamUrl(item.path)}" alt="${escapeHtml(item.name)}" loading="lazy" decoding="async">
                        <span class="badge-ext">${escapeHtml(item.ext || "IMG")}</span>
                    `;
                } else if (isVideo) {
                    const pct = item.progress && item.progress.duration > 0 && !item.progress.completed
                        ? Math.min(100, Math.round((item.progress.time / item.progress.duration) * 100))
                        : 0;
                    previewHtml = `
                        <div class="card-glyph video-bg">
                            <div class="play-overlay">
                                <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
                            </div>
                        </div>
                        <span class="badge-ext">${escapeHtml(item.ext || "VID")}</span>
                        ${item.subtitle ? `<span class="badge-cc">CC</span>` : ""}
                        ${pct > 0 ? `<div class="watch-progress-bar"><div class="watch-progress-fill" style="width:${pct}%"></div></div>` : ""}
                    `;
                } else {
                    previewHtml = `
                        <div class="card-glyph">${getCategoryGlyph(item.category)}</div>
                        ${item.ext ? `<span class="badge-ext">${escapeHtml(item.ext)}</span>` : ""}
                    `;
                }

                const primaryLabel = isVideo ? "Play" : isAudio ? "Listen" : isImage ? "View" : isDoc ? "Open" : "Download";
                const folderHintHtml = showFolderHint && item.folder
                    ? `<div class="card-path-hint" title="${escapeHtml(item.folder)}">📁 ${escapeHtml(item.folder)}</div>`
                    : "";

                card.innerHTML = `
                    <div class="card-preview">${previewHtml}</div>
                    <div class="card-body">
                        <div class="card-name" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</div>
                        ${folderHintHtml}
                        <div class="card-meta">
                            <span>${escapeHtml(formatBytes(item.size))}</span>
                            <span>${escapeHtml(formatDate(item.modified))}</span>
                        </div>
                    </div>
                    <div class="card-actions">
                        <button class="mini-btn primary act-open" type="button">${primaryLabel}</button>
                        <a class="mini-btn act-download" href="${downloadUrl(item.path)}" title="Download" download>↓</a>
                        <span class="spacer"></span>
                        <button class="mini-btn act-rename" type="button" title="Rename">✎</button>
                        <button class="mini-btn danger act-delete" type="button" title="Delete">🗑</button>
                    </div>
                `;

                card.addEventListener("click", (e) => {
                    if (e.target.closest(".act-download") || e.target.closest(".act-rename") || e.target.closest(".act-delete")) {
                        return;
                    }
                    openFileItem(item);
                });
            }

            const renameBtn = card.querySelector(".act-rename");
            const deleteBtn = card.querySelector(".act-delete");
            if (renameBtn) {
                renameBtn.addEventListener("click", (e) => {
                    e.stopPropagation();
                    promptRename(item);
                });
            }
            if (deleteBtn) {
                deleteBtn.addEventListener("click", (e) => {
                    e.stopPropagation();
                    promptDelete(item);
                });
            }

            frag.appendChild(card);
        });

        els.fileContainer.innerHTML = "";
        els.fileContainer.appendChild(frag);

        if (state.items.length > state.displayedCount) {
            els.loadMoreWrap.classList.remove("hidden");
            els.loadMoreBtn.textContent = `Load more (${state.items.length - state.displayedCount} remaining)`;
        } else {
            els.loadMoreWrap.classList.add("hidden");
        }
    }

    function openFileItem(item) {
        if (item.category === "video") {
            const list = state.items.filter((i) => i.type === "file" && i.category === "video");
            openVideoPlayer(item, list);
        } else if (item.category === "image") {
            const list = state.items.filter((i) => i.type === "file" && i.category === "image");
            openImageGallery(item, list);
        } else if (item.category === "audio") {
            const list = state.items.filter((i) => i.type === "file" && i.category === "audio");
            openAudioTrack(item, list);
        } else if (item.category === "pdf" || item.category === "code" || item.category === "text") {
            openDocViewer(item);
        } else {
            window.location.href = downloadUrl(item.path);
        }
    }

    /* =========================================
       CINEMA VIDEO / MOVIE PLAYER
    ========================================= */
    const video = els.videoEl;

    // Restore preferred volume
    const savedVol = Number(localStorage.getItem("lv_volume"));
    if (Number.isFinite(savedVol) && savedVol >= 0 && savedVol <= 1) {
        video.volume = savedVol;
        els.vidVolume.value = savedVol;
    }

    function showHud(text) {
        els.videoHudBadge.textContent = text;
        els.videoHudBadge.classList.remove("hidden");
        // Retrigger animation
        void els.videoHudBadge.offsetWidth;
        els.videoHudBadge.style.animation = "none";
        void els.videoHudBadge.offsetWidth;
        els.videoHudBadge.style.animation = "";
        clearTimeout(showHud._t);
        showHud._t = setTimeout(() => els.videoHudBadge.classList.add("hidden"), 580);
    }

    function wakeControls() {
        els.playerShell.classList.remove("idle");
        clearTimeout(state.idleTimer);
        const overlayOpen =
            !els.playlistDrawer.classList.contains("hidden") ||
            !els.speedMenu.classList.contains("hidden") ||
            !els.shortcutsPopover.classList.contains("hidden") ||
            !els.resumeBanner.classList.contains("hidden");
        if (!video.paused && !overlayOpen) {
            state.idleTimer = setTimeout(() => {
                if (!video.paused && !state.isSeeking) {
                    els.playerShell.classList.add("idle");
                }
            }, 2800);
        }
    }

    function clearVideoTracks() {
        Array.from(video.querySelectorAll("track")).forEach((t) => t.remove());
        if (state.subObjectUrl) {
            URL.revokeObjectURL(state.subObjectUrl);
            state.subObjectUrl = null;
        }
        state.subtitlesEnabled = false;
        els.vidSubBtn.classList.remove("active");
    }

    function attachSubtitleTrack(src, label = "Subtitles", enableNow = true) {
        clearVideoTracks();
        const track = document.createElement("track");
        track.kind = "subtitles";
        track.label = label;
        track.srclang = "en";
        track.src = src;
        track.default = enableNow;
        video.appendChild(track);

        track.addEventListener("load", () => {
            if (video.textTracks[0]) {
                video.textTracks[0].mode = enableNow ? "showing" : "hidden";
            }
        });
        state.subtitlesEnabled = enableNow;
        els.vidSubBtn.classList.toggle("active", enableNow);
    }

    function renderPlaylist() {
        els.playlistCount.textContent = `${state.videoPlaylist.length} video${state.videoPlaylist.length === 1 ? "" : "s"}`;
        els.playlistItems.innerHTML = "";
        state.videoPlaylist.forEach((item, idx) => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = `playlist-item ${idx === state.videoIndex ? "active" : ""}`;
            const prog = item.progress && item.progress.duration > 0 && !item.progress.completed
                ? ` • Resume ${formatTime(item.progress.time)}`
                : "";
            btn.innerHTML = `
                <span class="playlist-index">${idx === state.videoIndex ? "▶" : idx + 1}</span>
                <span class="playlist-item-info">
                    <span class="playlist-item-name" style="display:block">${escapeHtml(item.name)}</span>
                    <span class="playlist-item-sub">${escapeHtml(formatBytes(item.size))}${escapeHtml(prog)}</span>
                </span>
            `;
            btn.addEventListener("click", () => {
                saveWatchProgressNow();
                loadVideoAtIndex(idx);
            });
            els.playlistItems.appendChild(btn);
        });
    }

    async function loadVideoAtIndex(idx) {
        if (idx < 0 || idx >= state.videoPlaylist.length) return;
        state.videoIndex = idx;
        const item = state.videoPlaylist[idx];
        state.currentVideo = item;

        // Pause background audio dock if active
        if (!els.audioEl.paused) {
            els.audioEl.pause();
        }

        els.videoErrorOverlay.classList.add("hidden");
        els.resumeBanner.classList.add("hidden");
        els.videoSpinner.classList.remove("hidden");
        els.shortcutsPopover.classList.add("hidden");
        clearVideoTracks();

        els.videoTitle.textContent = item.name;
        els.videoMeta.textContent = `${(item.ext || "VIDEO").toUpperCase()} • ${formatBytes(item.size)}${item.folder ? ` • ${item.folder}` : ""}`;
        const dl = downloadUrl(item.path);
        els.videoDownloadBtn.href = dl;
        els.errDownloadBtn.href = dl;

        const absUrl = absoluteStreamUrl(item.path);
        els.errVlcDeepLink.href = `vlc://${absUrl}`;

        // Set stream source
        video.src = streamUrl(item.path);
        video.load();

        // Auto-attach matching server subtitle (.vtt/.srt)
        if (item.subtitle?.path) {
            attachSubtitleTrack(`/api/subtitle?path=${encodeURIComponent(item.subtitle.path)}`, item.subtitle.name, true);
        }

        renderPlaylist();
        updatePrevNextButtons();
        wakeControls();

        // Fetch latest synced watch progress across LAN devices
        try {
            const pRes = await fetch(`/api/watch-progress?path=${encodeURIComponent(item.path)}`);
            if (pRes.ok) {
                const pData = await pRes.json();
                const entry = pData.entry;
                if (entry && !entry.completed && entry.time >= 10) {
                    item.progress = entry;
                    els.resumeText.textContent = `Resume from ${formatTime(entry.time)}?`;
                    els.resumeBanner.classList.remove("hidden");
                    els.resumeYesBtn.onclick = () => {
                        video.currentTime = Math.min(entry.time, Math.max(0, (video.duration || entry.time) - 2));
                        els.resumeBanner.classList.add("hidden");
                        video.play().catch(() => {});
                        showHud(`Resumed at ${formatTime(entry.time)}`);
                    };
                    els.resumeNoBtn.onclick = () => {
                        video.currentTime = 0;
                        els.resumeBanner.classList.add("hidden");
                        video.play().catch(() => {});
                    };
                }
            }
        } catch {
            // Non-fatal
        }

        // Start playback
        video.play().catch(() => {
            // Autoplay blocked — wait for user click
            els.videoSpinner.classList.add("hidden");
        });
    }

    function openVideoPlayer(item, playlist) {
        state.videoPlaylist = playlist && playlist.length ? playlist : [item];
        const idx = state.videoPlaylist.findIndex((i) => i.path === item.path);
        els.videoModal.classList.remove("hidden");
        document.body.style.overflow = "hidden";
        pushOverlayHistory("video");
        loadVideoAtIndex(idx >= 0 ? idx : 0);

        clearInterval(state.progressSaveTimer);
        state.progressSaveTimer = setInterval(saveWatchProgressNow, 8000);
    }

    function hideVideoPlayerUI() {
        if (els.videoModal.classList.contains("hidden")) return;
        saveWatchProgressNow();
        clearInterval(state.progressSaveTimer);
        clearTimeout(state.idleTimer);
        video.pause();
        video.removeAttribute("src");
        video.load();
        clearVideoTracks();

        if (document.fullscreenElement) {
            document.exitFullscreen().catch(() => {});
        }
        els.videoModal.classList.add("hidden");
        els.playlistDrawer.classList.add("hidden");
        els.speedMenu.classList.add("hidden");
        els.shortcutsPopover.classList.add("hidden");
        els.resumeBanner.classList.add("hidden");
        document.body.style.overflow = "";
        state.currentVideo = null;
    }

    function closeVideoPlayer() {
        popOverlayOrRun("video", hideVideoPlayerUI);
    }

    function saveWatchProgressNow() {
        const item = state.currentVideo;
        if (!item || !Number.isFinite(video.currentTime) || video.currentTime < 5) return;
        const duration = Number.isFinite(video.duration) ? video.duration : 0;

        const payload = { path: item.path, time: video.currentTime, duration };
        item.progress = {
            time: Math.floor(video.currentTime),
            duration: Math.floor(duration),
            completed: duration > 30 && (video.currentTime / duration > 0.96)
        };

        fetch("/api/watch-progress", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
            keepalive: true
        }).catch(() => {});
    }

    function updatePrevNextButtons() {
        els.vidPrevBtn.disabled = state.videoIndex <= 0;
        els.vidNextBtn.disabled = state.videoIndex >= state.videoPlaylist.length - 1;
    }

    function togglePlayPause() {
        if (video.paused || video.ended) {
            video.play().catch(() => {});
            showHud("▶ Play");
        } else {
            video.pause();
            saveWatchProgressNow();
            showHud("❚❚ Pause");
        }
    }

    function seekRelative(delta) {
        if (!Number.isFinite(video.duration)) return;
        const target = Math.min(Math.max(0, video.currentTime + delta), video.duration);
        video.currentTime = target;
        showHud(`${delta > 0 ? "+" : ""}${delta}s`);
        wakeControls();
    }

    function updatePlayIcons() {
        const playing = !video.paused && !video.ended;
        els.playIcon.classList.toggle("hidden", playing);
        els.pauseIcon.classList.toggle("hidden", !playing);
    }

    function updateVolumeIcons() {
        const muted = video.muted || video.volume === 0;
        els.volHighIcon.classList.toggle("hidden", muted);
        els.volMuteIcon.classList.toggle("hidden", !muted);
        els.vidVolume.value = muted ? 0 : video.volume;
    }

    function updateTimeAndSeek() {
        const cur = video.currentTime || 0;
        const dur = Number.isFinite(video.duration) ? video.duration : 0;
        const pct = dur > 0 ? (cur / dur) * 100 : 0;

        if (!state.isSeeking) {
            els.seekPlayed.style.width = `${pct}%`;
            els.seekThumb.style.left = `${pct}%`;
            els.seekBar.setAttribute("aria-valuenow", String(Math.round(pct)));
        }

        if (state.showRemainingTime && dur > 0) {
            els.timeDisplay.textContent = `-${formatTime(dur - cur)} / ${formatTime(dur)}`;
        } else {
            els.timeDisplay.textContent = `${formatTime(cur)} / ${formatTime(dur)}`;
        }
    }

    function updateBufferedBar() {
        const dur = video.duration;
        if (!Number.isFinite(dur) || dur <= 0 || video.buffered.length === 0) {
            els.seekBuffered.style.width = "0%";
            return;
        }
        const cur = video.currentTime;
        let end = 0;
        for (let i = 0; i < video.buffered.length; i++) {
            if (video.buffered.start(i) <= cur && video.buffered.end(i) >= cur) {
                end = video.buffered.end(i);
                break;
            }
            if (video.buffered.end(i) > end) end = video.buffered.end(i);
        }
        els.seekBuffered.style.width = `${Math.min(100, (end / dur) * 100)}%`;
    }

    function toggleFullscreen() {
        if (document.fullscreenElement) {
            document.exitFullscreen().catch(() => {});
        } else if (els.playerShell.requestFullscreen) {
            els.playerShell.requestFullscreen().catch(() => {});
        } else if (video.webkitEnterFullscreen) {
            // iOS Safari native fullscreen fallback
            video.webkitEnterFullscreen();
        }
    }

    function setPlaybackSpeed(rate) {
        video.playbackRate = rate;
        els.vidSpeedBtn.textContent = `${rate}×`;
        els.speedMenu.querySelectorAll("button").forEach((b) => {
            b.classList.toggle("active", Number(b.dataset.speed) === rate);
        });
        showHud(`Speed ${rate}×`);
    }

    function toggleSubtitlesOrPickFile() {
        const tracks = video.textTracks;
        if (tracks && tracks.length > 0) {
            state.subtitlesEnabled = !state.subtitlesEnabled;
            for (let i = 0; i < tracks.length; i++) {
                tracks[i].mode = state.subtitlesEnabled ? "showing" : "hidden";
            }
            els.vidSubBtn.classList.toggle("active", state.subtitlesEnabled);
            showHud(state.subtitlesEnabled ? "Subtitles On" : "Subtitles Off");
        } else {
            els.subFileInput.click();
        }
    }

    // Video Events
    video.addEventListener("play", () => {
        updatePlayIcons();
        wakeControls();
    });
    video.addEventListener("pause", () => {
        updatePlayIcons();
        els.playerShell.classList.remove("idle");
    });
    video.addEventListener("waiting", () => els.videoSpinner.classList.remove("hidden"));
    video.addEventListener("canplay", () => els.videoSpinner.classList.add("hidden"));
    video.addEventListener("playing", () => els.videoSpinner.classList.add("hidden"));
    video.addEventListener("loadedmetadata", () => {
        updateTimeAndSeek();
        updateBufferedBar();
    });
    video.addEventListener("timeupdate", () => {
        updateTimeAndSeek();
        if (video.currentTime > 12) {
            // Hide resume banner once user actively watches past 12s
            // (Keep visible if still at start)
        }
    });
    video.addEventListener("progress", updateBufferedBar);
    video.addEventListener("ended", () => {
        saveWatchProgressNow();
        if (els.autoplayNextToggle.checked && state.videoIndex < state.videoPlaylist.length - 1) {
            showHud("Next video…");
            setTimeout(() => loadVideoAtIndex(state.videoIndex + 1), 650);
        }
    });
    video.addEventListener("error", () => {
        if (!state.currentVideo) return;
        els.videoSpinner.classList.add("hidden");
        els.videoErrorOverlay.classList.remove("hidden");
    });

    // Seek Bar Drag & Hover
    function getSeekRatio(clientX) {
        const rect = els.seekBar.getBoundingClientRect();
        return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    }

    els.seekBar.addEventListener("pointerdown", (e) => {
        state.isSeeking = true;
        els.seekBar.classList.add("dragging");
        els.seekBar.setPointerCapture(e.pointerId);
        const r = getSeekRatio(e.clientX);
        els.seekPlayed.style.width = `${r * 100}%`;
        els.seekThumb.style.left = `${r * 100}%`;
    });

    els.seekBar.addEventListener("pointermove", (e) => {
        const r = getSeekRatio(e.clientX);
        const dur = Number.isFinite(video.duration) ? video.duration : 0;
        els.seekTooltip.classList.remove("hidden");
        els.seekTooltip.style.left = `${r * 100}%`;
        els.seekTooltip.textContent = formatTime(r * dur);
        if (state.isSeeking) {
            els.seekPlayed.style.width = `${r * 100}%`;
            els.seekThumb.style.left = `${r * 100}%`;
        }
    });

    els.seekBar.addEventListener("pointerup", (e) => {
        if (!state.isSeeking) return;
        state.isSeeking = false;
        els.seekBar.classList.remove("dragging");
        const r = getSeekRatio(e.clientX);
        if (Number.isFinite(video.duration)) {
            video.currentTime = r * video.duration;
            saveWatchProgressNow();
        }
    });

    els.seekBar.addEventListener("pointerleave", () => {
        els.seekTooltip.classList.add("hidden");
    });

    // Stage clicks & mobile double-tap
    let lastTapTime = 0;
    let lastTapSide = "";
    els.videoStage.addEventListener("click", (e) => {
        if (e.target.closest(".playlist-drawer") || e.target.closest(".resume-banner") || e.target.closest(".shortcuts-popover") || e.target.closest(".video-error-overlay")) {
            return;
        }
        const now = Date.now();
        const rect = els.videoStage.getBoundingClientRect();
        const xRatio = (e.clientX - rect.left) / rect.width;
        const side = xRatio < 0.3 ? "left" : xRatio > 0.7 ? "right" : "center";

        if (now - lastTapTime < 280 && side === lastTapSide && side !== "center") {
            seekRelative(side === "left" ? -10 : 10);
            const zone = side === "left" ? els.tapZoneLeft : els.tapZoneRight;
            zone.classList.add("flash");
            setTimeout(() => zone.classList.remove("flash"), 380);
            lastTapTime = 0;
            return;
        }

        lastTapTime = now;
        lastTapSide = side;
        togglePlayPause();
    });

    els.videoStage.addEventListener("dblclick", (e) => {
        if (e.target.closest(".playlist-drawer") || e.target.closest(".video-error-overlay")) return;
        toggleFullscreen();
    });

    els.playerShell.addEventListener("mousemove", wakeControls);
    els.playerShell.addEventListener("touchstart", wakeControls, { passive: true });

    // Player Button Bindings
    els.closeVideoBtn.addEventListener("click", closeVideoPlayer);
    els.vidPlayBtn.addEventListener("click", togglePlayPause);
    els.vidPrevBtn.addEventListener("click", () => { saveWatchProgressNow(); loadVideoAtIndex(state.videoIndex - 1); });
    els.vidNextBtn.addEventListener("click", () => { saveWatchProgressNow(); loadVideoAtIndex(state.videoIndex + 1); });
    els.vidSkipBackBtn.addEventListener("click", () => seekRelative(-10));
    els.vidSkipFwdBtn.addEventListener("click", () => seekRelative(10));
    els.vidMuteBtn.addEventListener("click", () => {
        video.muted = !video.muted;
        updateVolumeIcons();
        showHud(video.muted ? "🔇 Muted" : `🔊 ${Math.round(video.volume * 100)}%`);
    });
    els.vidVolume.addEventListener("input", () => {
        const val = Number(els.vidVolume.value);
        video.volume = val;
        video.muted = val === 0;
        localStorage.setItem("lv_volume", String(val));
        updateVolumeIcons();
    });
    els.timeDisplay.addEventListener("click", () => {
        state.showRemainingTime = !state.showRemainingTime;
        updateTimeAndSeek();
    });
    els.vidSubBtn.addEventListener("click", toggleSubtitlesOrPickFile);
    els.subFileInput.addEventListener("change", async () => {
        const file = els.subFileInput.files?.[0];
        if (!file) return;
        let text = await file.text();
        if (file.name.toLowerCase().endsWith(".srt")) {
            text = "WEBVTT\n\n" + text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2");
        }
        const blob = new Blob([text], { type: "text/vtt" });
        state.subObjectUrl = URL.createObjectURL(blob);
        attachSubtitleTrack(state.subObjectUrl, file.name, true);
        toast(`Loaded subtitle: ${file.name}`, "success");
        els.subFileInput.value = "";
    });
    els.vidSpeedBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        els.speedMenu.classList.toggle("hidden");
    });
    els.speedMenu.querySelectorAll("button").forEach((btn) => {
        btn.addEventListener("click", () => {
            setPlaybackSpeed(Number(btn.dataset.speed));
            els.speedMenu.classList.add("hidden");
        });
    });
    els.vidFitBtn.addEventListener("click", () => {
        state.videoFitIdx = (state.videoFitIdx + 1) % FIT_MODES.length;
        const mode = FIT_MODES[state.videoFitIdx];
        video.className = mode.cls;
        els.vidFitBtn.textContent = mode.label;
        showHud(`Aspect: ${mode.label}`);
    });
    els.vidLoopBtn.addEventListener("click", () => {
        video.loop = !video.loop;
        els.vidLoopBtn.classList.toggle("active", video.loop);
        showHud(video.loop ? "Loop On" : "Loop Off");
    });
    els.vidPipBtn.addEventListener("click", async () => {
        try {
            if (document.pictureInPictureElement) {
                await document.exitPictureInPicture();
            } else if (document.pictureInPictureEnabled) {
                await video.requestPictureInPicture();
            } else {
                toast("Picture-in-Picture not supported in this browser", "info");
            }
        } catch {
            toast("Unable to enter Picture-in-Picture", "error");
        }
    });
    els.vidFullscreenBtn.addEventListener("click", toggleFullscreen);
    els.togglePlaylistBtn.addEventListener("click", () => {
        els.playlistDrawer.classList.toggle("hidden");
        els.togglePlaylistBtn.classList.toggle("active", !els.playlistDrawer.classList.contains("hidden"));
        wakeControls();
    });
    els.shortcutsBtn.addEventListener("click", () => els.shortcutsPopover.classList.toggle("hidden"));
    els.closeShortcutsBtn.addEventListener("click", () => els.shortcutsPopover.classList.add("hidden"));
    els.copyStreamUrlBtn.addEventListener("click", () => {
        if (state.currentVideo) copyText(absoluteStreamUrl(state.currentVideo.path), "Stream URL copied — paste into VLC/MX Player");
    });
    els.errCopyUrlBtn.addEventListener("click", () => {
        if (state.currentVideo) copyText(absoluteStreamUrl(state.currentVideo.path), "Stream URL copied — paste into VLC/MX Player");
    });

    document.addEventListener("fullscreenchange", () => {
        const isFs = Boolean(document.fullscreenElement);
        els.fsEnterIcon.classList.toggle("hidden", isFs);
        els.fsExitIcon.classList.toggle("hidden", !isFs);
    });

    /* =========================================
       PHOTO LIGHTBOX GALLERY (WINDOWED THUMBS)
    ========================================= */
    function resetImgTransform() {
        state.imgZoom = 1;
        state.imgRotate = 0;
        state.imgPanX = 0;
        state.imgPanY = 0;
        applyImgTransform();
    }

    function applyImgTransform() {
        els.viewerImage.style.transform = `translate(${state.imgPanX}px, ${state.imgPanY}px) scale(${state.imgZoom}) rotate(${state.imgRotate}deg)`;
        els.imgZoomResetBtn.textContent = `${Math.round(state.imgZoom * 100)}%`;
    }

    function openImageGallery(item, list) {
        state.galleryItems = list && list.length ? list : [item];
        state.galleryIndex = Math.max(0, state.galleryItems.findIndex((i) => i.path === item.path));
        els.imageModal.classList.remove("hidden");
        document.body.style.overflow = "hidden";
        pushOverlayHistory("image");
        showGalleryImage();
    }

    function showGalleryImage() {
        const item = state.galleryItems[state.galleryIndex];
        if (!item) return;

        resetImgTransform();
        els.viewerImage.src = streamUrl(item.path);
        els.imgName.textContent = item.name;
        els.imgCounter.textContent = `${state.galleryIndex + 1} / ${state.galleryItems.length}`;
        els.imgDownloadBtn.href = downloadUrl(item.path);

        // Preload immediate neighbors for instant navigation
        [-1, 1].forEach((offset) => {
            const ni = (state.galleryIndex + offset + state.galleryItems.length) % state.galleryItems.length;
            if (ni !== state.galleryIndex) {
                const pre = new Image();
                pre.src = streamUrl(state.galleryItems[ni].path);
            }
        });

        // Windowed thumbnails (only ±12 around active — fast even for 1,000+ photos!)
        const windowRadius = 12;
        const start = Math.max(0, state.galleryIndex - windowRadius);
        const end = Math.min(state.galleryItems.length - 1, state.galleryIndex + windowRadius);

        els.thumbStrip.innerHTML = "";
        for (let i = start; i <= end; i++) {
            const thumb = document.createElement("img");
            thumb.src = streamUrl(state.galleryItems[i].path);
            thumb.alt = state.galleryItems[i].name;
            thumb.loading = "lazy";
            thumb.decoding = "async";
            thumb.className = `thumb-item ${i === state.galleryIndex ? "active" : ""}`;
            thumb.addEventListener("click", () => {
                state.galleryIndex = i;
                showGalleryImage();
            });
            els.thumbStrip.appendChild(thumb);
        }

        const activeEl = els.thumbStrip.querySelector(".thumb-item.active");
        if (activeEl) activeEl.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
    }

    function stepGallery(delta) {
        if (!state.galleryItems.length) return;
        state.galleryIndex = (state.galleryIndex + delta + state.galleryItems.length) % state.galleryItems.length;
        showGalleryImage();
    }

    function stopSlideshow() {
        if (state.slideshowTimer) {
            clearInterval(state.slideshowTimer);
            state.slideshowTimer = null;
        }
        els.imgSlideshowBtn.classList.remove("active");
        els.imgSlideshowBtn.textContent = "▶ Slideshow";
    }

    function hideImageGalleryUI() {
        if (els.imageModal.classList.contains("hidden")) return;
        stopSlideshow();
        els.imageModal.classList.add("hidden");
        els.viewerImage.src = "";
        document.body.style.overflow = "";
    }

    function closeImageGallery() {
        popOverlayOrRun("image", hideImageGalleryUI);
    }

    els.closeImageBtn.addEventListener("click", closeImageGallery);
    els.prevImageBtn.addEventListener("click", () => stepGallery(-1));
    els.nextImageBtn.addEventListener("click", () => stepGallery(1));
    els.imgZoomInBtn.addEventListener("click", () => { state.imgZoom = Math.min(5, state.imgZoom + 0.4); applyImgTransform(); });
    els.imgZoomOutBtn.addEventListener("click", () => {
        state.imgZoom = Math.max(0.5, state.imgZoom - 0.4);
        if (state.imgZoom <= 1) { state.imgPanX = 0; state.imgPanY = 0; }
        applyImgTransform();
    });
    els.imgZoomResetBtn.addEventListener("click", resetImgTransform);
    els.imgRotateBtn.addEventListener("click", () => { state.imgRotate = (state.imgRotate + 90) % 360; applyImgTransform(); });
    els.imgSlideshowBtn.addEventListener("click", () => {
        if (state.slideshowTimer) {
            stopSlideshow();
        } else {
            els.imgSlideshowBtn.classList.add("active");
            els.imgSlideshowBtn.textContent = "❚❚ Pause";
            state.slideshowTimer = setInterval(() => stepGallery(1), 3200);
        }
    });

    // Mouse wheel zoom + pan
    els.imgStage.addEventListener("wheel", (e) => {
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.25 : -0.25;
        state.imgZoom = Math.min(5, Math.max(0.5, state.imgZoom + delta));
        if (state.imgZoom <= 1) { state.imgPanX = 0; state.imgPanY = 0; }
        applyImgTransform();
    }, { passive: false });

    let panDragging = false;
    let panStartX = 0;
    let panStartY = 0;
    els.viewerImage.addEventListener("pointerdown", (e) => {
        if (state.imgZoom <= 1) return;
        panDragging = true;
        panStartX = e.clientX - state.imgPanX;
        panStartY = e.clientY - state.imgPanY;
        els.viewerImage.classList.add("dragging");
        els.viewerImage.setPointerCapture(e.pointerId);
    });
    els.viewerImage.addEventListener("pointermove", (e) => {
        if (!panDragging) return;
        state.imgPanX = e.clientX - panStartX;
        state.imgPanY = e.clientY - panStartY;
        applyImgTransform();
    });
    els.viewerImage.addEventListener("pointerup", () => {
        panDragging = false;
        els.viewerImage.classList.remove("dragging");
    });
    els.viewerImage.addEventListener("dblclick", () => {
        if (state.imgZoom > 1) resetImgTransform();
        else { state.imgZoom = 2.2; applyImgTransform(); }
    });

    // Touch swipe for gallery
    let swipeStartX = 0;
    els.imgStage.addEventListener("touchstart", (e) => { swipeStartX = e.changedTouches[0].screenX; }, { passive: true });
    els.imgStage.addEventListener("touchend", (e) => {
        if (state.imgZoom > 1) return;
        const diff = e.changedTouches[0].screenX - swipeStartX;
        if (Math.abs(diff) > 55) stepGallery(diff < 0 ? 1 : -1);
    }, { passive: true });

    /* =========================================
       AUDIO DOCK PLAYER
    ========================================= */
    const audio = els.audioEl;

    function openAudioTrack(item, list) {
        state.audioPlaylist = list && list.length ? list : [item];
        state.audioIndex = Math.max(0, state.audioPlaylist.findIndex((i) => i.path === item.path));
        playAudioAtIndex(state.audioIndex);
    }

    function playAudioAtIndex(idx) {
        const item = state.audioPlaylist[idx];
        if (!item) return;
        state.audioIndex = idx;
        els.audioDock.classList.remove("hidden");
        els.audioTitle.textContent = item.name;
        els.audioSub.textContent = `${(item.ext || "AUDIO").toUpperCase()} • ${formatBytes(item.size)}`;
        els.audioDownload.href = downloadUrl(item.path);
        audio.src = streamUrl(item.path);
        audio.play().catch(() => {});
    }

    audio.addEventListener("play", () => { els.audioPlayBtn.textContent = "❚❚"; });
    audio.addEventListener("pause", () => { els.audioPlayBtn.textContent = "▶"; });
    audio.addEventListener("timeupdate", () => {
        if (!Number.isFinite(audio.duration)) return;
        els.audioSeek.value = String((audio.currentTime / audio.duration) * 100);
        els.audioCurrent.textContent = formatTime(audio.currentTime);
        els.audioDuration.textContent = formatTime(audio.duration);
    });
    audio.addEventListener("ended", () => {
        if (audio.loop) return;
        if (state.audioIndex < state.audioPlaylist.length - 1) playAudioAtIndex(state.audioIndex + 1);
    });
    els.audioPlayBtn.addEventListener("click", () => (audio.paused ? audio.play() : audio.pause()));
    els.audioPrevBtn.addEventListener("click", () => { if (state.audioIndex > 0) playAudioAtIndex(state.audioIndex - 1); });
    els.audioNextBtn.addEventListener("click", () => { if (state.audioIndex < state.audioPlaylist.length - 1) playAudioAtIndex(state.audioIndex + 1); });
    els.audioLoopBtn.addEventListener("click", () => {
        audio.loop = !audio.loop;
        els.audioLoopBtn.classList.toggle("active", audio.loop);
    });
    els.audioSeek.addEventListener("input", () => {
        if (Number.isFinite(audio.duration)) {
            audio.currentTime = (Number(els.audioSeek.value) / 100) * audio.duration;
        }
    });
    els.audioVolume.addEventListener("input", () => { audio.volume = Number(els.audioVolume.value); });
    els.audioCloseBtn.addEventListener("click", () => {
        audio.pause();
        audio.removeAttribute("src");
        els.audioDock.classList.add("hidden");
    });

    /* =========================================
       DOCUMENT / PDF / CODE VIEWER
    ========================================= */
    async function openDocViewer(item) {
        els.docName.textContent = item.name;
        els.docMeta.textContent = `${(item.ext || "FILE").toUpperCase()} • ${formatBytes(item.size)}`;
        els.docOpenTabBtn.href = streamUrl(item.path);
        els.docDownloadBtn.href = downloadUrl(item.path);
        els.docWrapBtn.classList.add("hidden");
        els.docCopyBtn.classList.add("hidden");
        els.docBody.innerHTML = `<div class="empty-state" style="border:none;background:transparent"><p>Loading preview…</p></div>`;
        els.docModal.classList.remove("hidden");
        document.body.style.overflow = "hidden";
        pushOverlayHistory("doc");

        if (item.category === "pdf") {
            els.docBody.innerHTML = `<iframe src="${streamUrl(item.path)}" title="${escapeHtml(item.name)}"></iframe>`;
            return;
        }

        try {
            const res = await fetch(`/api/text?path=${encodeURIComponent(item.path)}`);
            const data = await res.json();
            if (!res.ok) {
                els.docBody.innerHTML = `<div class="empty-state" style="border:none"><p>${escapeHtml(data.error || "Unable to preview file")}</p></div>`;
                return;
            }
            els.docMeta.textContent = `${(data.ext || "TXT").toUpperCase()} • ${data.lines} lines • ${formatBytes(data.size)}`;
            els.docWrapBtn.classList.remove("hidden");
            els.docCopyBtn.classList.remove("hidden");

            let html = "";
            if (data.truncated) {
                html += `<div class="doc-notice">Preview truncated to first 512 KB. Download the file to view all ${formatBytes(data.size)}.</div>`;
            }
            html += `<pre id="codePre" class="code-viewer">${escapeHtml(data.content)}</pre>`;
            els.docBody.innerHTML = html;

            els.docWrapBtn.onclick = () => {
                const pre = $("codePre");
                if (pre) {
                    pre.classList.toggle("wrap");
                    els.docWrapBtn.classList.toggle("active", pre.classList.contains("wrap"));
                }
            };
            els.docCopyBtn.onclick = () => copyText(data.content, "File content copied");
        } catch (err) {
            els.docBody.innerHTML = `<div class="empty-state" style="border:none"><p>${escapeHtml(err.message)}</p></div>`;
        }
    }

    function hideDocViewerUI() {
        if (els.docModal.classList.contains("hidden")) return;
        els.docModal.classList.add("hidden");
        els.docBody.innerHTML = "";
        document.body.style.overflow = "";
    }

    function closeDocViewer() {
        popOverlayOrRun("doc", hideDocViewerUI);
    }

    els.closeDocBtn.addEventListener("click", closeDocViewer);
    els.docModal.addEventListener("click", (e) => { if (e.target === els.docModal) closeDocViewer(); });

    /* =========================================
       CONNECT DEVICE MODAL
    ========================================= */
    async function openConnectModal({ replaceOverlay = false } = {}) {
        els.connectModal.classList.remove("hidden");
        pushOverlayHistory("connect", { replace: replaceOverlay });
        await loadServerInfo();
        const info = state.serverInfo;

        if (!info) {
            els.lanUrlList.innerHTML = `<p class="dialog-sub">Unable to fetch LAN addresses.</p>`;
            return;
        }

        const urls = info.urls?.length
            ? info.urls
            : [{ name: "Localhost", url: info.localhostUrl }];

        els.lanUrlList.innerHTML = urls.map((u) => `
            <div class="lan-url-row">
                <div class="lan-url-info">
                    <div class="lan-url-label">${escapeHtml(u.name)}</div>
                    <div class="lan-url-val">${escapeHtml(u.url)}</div>
                </div>
                <button class="btn btn-primary btn-sm copy-lan-btn" data-url="${escapeHtml(u.url)}" type="button">Copy</button>
            </div>
        `).join("");

        els.lanUrlList.querySelectorAll(".copy-lan-btn").forEach((btn) => {
            btn.addEventListener("click", () => copyText(btn.dataset.url, "LAN address copied!"));
        });

        const ff = info.ffmpegAvailable ? "FFmpeg ready" : "Direct HTTP 206 streaming";
        els.connectServerMeta.textContent = `Host: ${info.hostname} • Shared: ${info.rootName} • ${ff} • Port ${info.port}`;
    }

    function hideConnectModalUI() {
        els.connectModal.classList.add("hidden");
    }

    function closeConnectModal() {
        popOverlayOrRun("connect", hideConnectModalUI);
    }

    els.topConnectBtn.addEventListener("click", () => openConnectModal());
    els.sidebarConnectBtn.addEventListener("click", () => {
        const hadSidebarOverlay = window.history.state?.overlay === "sidebar";
        hideMobileSidebarUI();
        openConnectModal({ replaceOverlay: hadSidebarOverlay });
    });
    els.closeConnectBtn.addEventListener("click", closeConnectModal);
    els.connectModal.addEventListener("click", (e) => { if (e.target === els.connectModal) closeConnectModal(); });

    /* =========================================
       UPLOAD (STREAMING, PROGRESS, DRAG & DROP)
    ========================================= */
    function uploadFiles(fileList) {
        const files = Array.from(fileList || []);
        if (!files.length) return;
        const targetFolder = state.tab === "files" ? state.currentPath : "";

        els.uploadPanel.classList.remove("hidden");
        els.uploadPanelTitle.textContent = `Uploading ${files.length} file${files.length === 1 ? "" : "s"}…`;

        let completed = 0;

        files.forEach((file) => {
            const row = document.createElement("div");
            row.className = "upload-item";
            row.innerHTML = `
                <div class="upload-item-top">
                    <span class="upload-item-name">${escapeHtml(file.name)}</span>
                    <span class="upload-pct">0%</span>
                </div>
                <div class="upload-bar"><div></div></div>
            `;
            els.uploadList.prepend(row);

            const pctEl = row.querySelector(".upload-pct");
            const barWrap = row.querySelector(".upload-bar");
            const barFill = barWrap.querySelector("div");

            const xhr = new XMLHttpRequest();
            const qs = new URLSearchParams({ path: targetFolder, name: file.name });
            xhr.open("PUT", `/api/upload?${qs}`, true);
            xhr.setRequestHeader("Content-Type", "application/octet-stream");

            xhr.upload.onprogress = (ev) => {
                if (ev.lengthComputable) {
                    const pct = Math.round((ev.loaded / ev.total) * 100);
                    pctEl.textContent = `${pct}%`;
                    barFill.style.width = `${pct}%`;
                }
            };

            xhr.onload = () => {
                completed++;
                if (xhr.status >= 200 && xhr.status < 300) {
                    pctEl.textContent = "Done";
                    barFill.style.width = "100%";
                    barWrap.classList.add("done");
                    if (completed === files.length) {
                        els.uploadPanelTitle.textContent = "All uploads complete";
                        toast(`Uploaded ${files.length} file${files.length === 1 ? "" : "s"}`, "success");
                        loadServerInfo(true);
                        loadCurrentView();
                    }
                } else {
                    pctEl.textContent = "Failed";
                    barFill.style.width = "100%";
                    barWrap.classList.add("error");
                    toast(`Upload failed: ${file.name}`, "error");
                }
            };

            xhr.onerror = () => {
                completed++;
                pctEl.textContent = "Error";
                barWrap.classList.add("error");
                toast(`Network error uploading ${file.name}`, "error");
            };

            xhr.send(file);
        });
    }

    els.uploadBtn.addEventListener("click", () => els.fileUploadInput.click());
    els.fileUploadInput.addEventListener("change", () => {
        uploadFiles(els.fileUploadInput.files);
        els.fileUploadInput.value = "";
    });
    els.closeUploadPanel.addEventListener("click", () => {
        els.uploadPanel.classList.add("hidden");
        els.uploadList.innerHTML = "";
    });

    // Global drag & drop
    let dragCounter = 0;
    window.addEventListener("dragenter", (e) => {
        if (!e.dataTransfer?.types?.includes("Files")) return;
        dragCounter++;
        els.dropTargetLabel.textContent = state.tab === "files" && state.currentPath ? `To folder: /${state.currentPath}` : "To Vault root folder";
        els.dropOverlay.classList.remove("hidden");
    });
    window.addEventListener("dragover", (e) => {
        if (e.dataTransfer?.types?.includes("Files")) e.preventDefault();
    });
    window.addEventListener("dragleave", () => {
        dragCounter--;
        if (dragCounter <= 0) {
            dragCounter = 0;
            els.dropOverlay.classList.add("hidden");
        }
    });
    window.addEventListener("drop", (e) => {
        e.preventDefault();
        dragCounter = 0;
        els.dropOverlay.classList.add("hidden");
        if (e.dataTransfer?.files?.length) {
            uploadFiles(e.dataTransfer.files);
        }
    });

    /* =========================================
       CUSTOM PROMPT / CONFIRM DIALOGS
    ========================================= */
    let promptResolver = null;
    function showPrompt({ title, message, value = "", showInput = true, confirmText = "Confirm", danger = false }) {
        els.promptTitle.textContent = title;
        els.promptMessage.textContent = message;
        els.promptInput.style.display = showInput ? "block" : "none";
        els.promptInput.value = value;
        els.promptConfirmBtn.textContent = confirmText;
        els.promptConfirmBtn.className = danger ? "btn btn-danger" : "btn btn-primary";
        els.promptModal.classList.remove("hidden");
        pushOverlayHistory("prompt");
        if (showInput) setTimeout(() => { els.promptInput.focus(); els.promptInput.select(); }, 30);

        return new Promise((resolve) => {
            promptResolver = resolve;
        });
    }

    function hidePromptUI(val) {
        els.promptModal.classList.add("hidden");
        if (promptResolver) {
            const r = promptResolver;
            promptResolver = null;
            r(val);
        }
    }

    function finishPrompt(val) {
        popOverlayOrRun("prompt", () => hidePromptUI(val));
        // If we triggered history.back(), resolve the awaiting promise right away
        if (promptResolver) {
            const r = promptResolver;
            promptResolver = null;
            r(val);
        }
    }

    els.promptForm.addEventListener("submit", (e) => {
        e.preventDefault();
        finishPrompt(els.promptInput.style.display === "none" ? true : els.promptInput.value.trim());
    });
    els.promptCancelBtn.addEventListener("click", () => finishPrompt(null));
    els.closePromptBtn.addEventListener("click", () => finishPrompt(null));
    els.promptModal.addEventListener("click", (e) => { if (e.target === els.promptModal) finishPrompt(null); });

    async function createNewFolder() {
        const name = await showPrompt({
            title: "Create New Folder",
            message: state.tab === "files" && state.currentPath ? `Inside /${state.currentPath}` : "Inside Vault root",
            value: "",
            confirmText: "Create"
        });
        if (!name) return;
        const res = await fetch("/api/mkdir", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ path: state.tab === "files" ? state.currentPath : "", name })
        });
        const data = await res.json();
        if (!res.ok) {
            toast(data.error || "Could not create folder", "error");
            return;
        }
        toast(`Created folder "${data.name}"`, "success");
        loadServerInfo(true);
        loadCurrentView();
    }

    async function promptRename(item) {
        const newName = await showPrompt({
            title: `Rename ${item.type === "folder" ? "Folder" : "File"}`,
            message: "Enter a new name:",
            value: item.name,
            confirmText: "Rename"
        });
        if (!newName || newName === item.name) return;
        const res = await fetch("/api/rename", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ path: item.path, newName })
        });
        const data = await res.json();
        if (!res.ok) {
            toast(data.error || "Rename failed", "error");
            return;
        }
        toast("Renamed successfully", "success");
        loadServerInfo(true);
        loadCurrentView();
    }

    async function promptDelete(item) {
        const ok = await showPrompt({
            title: `Delete ${item.type === "folder" ? "Folder" : "File"}`,
            message: `Permanently delete "${item.name}"?${item.type === "folder" ? " Everything inside will also be removed." : ""}`,
            showInput: false,
            confirmText: "Delete",
            danger: true
        });
        if (!ok) return;
        const res = await fetch(`/api/delete?path=${encodeURIComponent(item.path)}`, { method: "DELETE" });
        const data = await res.json();
        if (!res.ok) {
            toast(data.error || "Delete failed", "error");
            return;
        }
        toast(`Deleted "${item.name}"`, "success");
        loadServerInfo(true);
        loadCurrentView();
    }

    els.newFolderBtn.addEventListener("click", createNewFolder);

    /* =========================================
       NAVIGATION, SEARCH, TOOLBAR CONTROLS
    ========================================= */
    function updateActiveTabUI() {
        document.querySelectorAll(".nav-item").forEach((b) => {
            b.classList.toggle("active", b.dataset.tab === state.tab);
        });
    }

    function clearSearchSilent() {
        state.searchQuery = "";
        els.searchBox.value = "";
        els.clearSearchBtn.classList.add("hidden");
    }

    function hideMobileSidebarUI() {
        els.sidebar.classList.remove("open");
        els.sidebarBackdrop.classList.add("hidden");
    }

    function closeMobileSidebar() {
        popOverlayOrRun("sidebar", hideMobileSidebarUI);
    }

    document.querySelectorAll(".nav-item").forEach((btn) => {
        btn.addEventListener("click", () => {
            const hadSidebarOverlay = window.history.state?.overlay === "sidebar";
            clearSearchSilent();
            state.tab = btn.dataset.tab;
            state.mediaFolderFilter = "";
            updateActiveTabUI();
            hideMobileSidebarUI();
            // Replace sidebar overlay entry with the new view entry so Back doesn't reopen drawer
            pushViewHistory({ replace: hadSidebarOverlay });
            loadCurrentView();
        });
    });

    els.menuBtn.addEventListener("click", () => {
        els.sidebar.classList.add("open");
        els.sidebarBackdrop.classList.remove("hidden");
        pushOverlayHistory("sidebar");
    });
    els.sidebarBackdrop.addEventListener("click", closeMobileSidebar);

    els.backBtn.addEventListener("click", () => {
        if (state.searchQuery) {
            clearSearchSilent();
            pushViewHistory();
            loadCurrentView();
            return;
        }
        if (state.tab === "files" && state.parentPath !== null) {
            state.currentPath = state.parentPath;
            pushViewHistory();
            loadFolder(state.parentPath);
        }
    });

    let searchTimer = null;
    els.searchBox.addEventListener("input", () => {
        const val = els.searchBox.value.trim();
        els.clearSearchBtn.classList.toggle("hidden", !val);
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
            const wasSearching = Boolean(state.searchQuery);
            state.searchQuery = val;
            pushViewHistory({ replace: wasSearching && Boolean(val) });
            loadCurrentView();
        }, 220);
    });

    els.clearSearchBtn.addEventListener("click", () => {
        clearSearchSilent();
        pushViewHistory();
        loadCurrentView();
    });

    els.sortSelect.value = state.sortBy;
    els.sortSelect.addEventListener("change", () => {
        state.sortBy = els.sortSelect.value;
        localStorage.setItem("lv_sort", state.sortBy);
        if (state.tab !== "files" && !state.searchQuery) {
            loadMediaLibrary(state.tab);
        } else {
            state.items = applySort(state.items);
            renderItems({ showFolderHint: state.tab !== "files" || Boolean(state.searchQuery) });
        }
    });

    els.hiddenToggleBtn.classList.toggle("active", state.showHidden);
    els.hiddenToggleBtn.addEventListener("click", () => {
        state.showHidden = !state.showHidden;
        localStorage.setItem("lv_hidden", state.showHidden ? "1" : "0");
        els.hiddenToggleBtn.classList.toggle("active", state.showHidden);
        toast(state.showHidden ? "Showing system files" : "Hiding system files", "info");
        loadCurrentView();
    });

    function updateLayoutUI() {
        els.gridViewBtn.classList.toggle("active", state.layout === "grid");
        els.listViewBtn.classList.toggle("active", state.layout === "list");
        els.fileContainer.className = state.layout === "list" ? "file-list" : "file-grid";
    }
    updateLayoutUI();

    els.gridViewBtn.addEventListener("click", () => {
        state.layout = "grid";
        localStorage.setItem("lv_layout", "grid");
        updateLayoutUI();
    });
    els.listViewBtn.addEventListener("click", () => {
        state.layout = "list";
        localStorage.setItem("lv_layout", "list");
        updateLayoutUI();
    });

    els.refreshBtn.addEventListener("click", () => {
        loadServerInfo(true);
        loadCurrentView();
        toast("Refreshed", "info", 1400);
    });

    els.loadMoreBtn.addEventListener("click", () => {
        state.displayedCount += PAGE_SIZE;
        renderItems({ showFolderHint: state.tab !== "files" || Boolean(state.searchQuery) });
    });

    /* =========================================
       GLOBAL KEYBOARD SHORTCUTS
    ========================================= */
    document.addEventListener("keydown", (e) => {
        const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName);

        // Prompt modal
        if (!els.promptModal.classList.contains("hidden")) {
            if (e.key === "Escape") finishPrompt(null);
            return;
        }

        // Video player shortcuts
        if (!els.videoModal.classList.contains("hidden")) {
            wakeControls();
            if (e.key === "Escape") {
                if (!els.shortcutsPopover.classList.contains("hidden")) els.shortcutsPopover.classList.add("hidden");
                else if (!els.playlistDrawer.classList.contains("hidden")) els.playlistDrawer.classList.add("hidden");
                else closeVideoPlayer();
                return;
            }
            if (typing) return;
            const k = e.key.toLowerCase();
            if (e.key === " " || k === "k") { e.preventDefault(); togglePlayPause(); }
            else if (e.key === "ArrowLeft" || k === "j") { e.preventDefault(); seekRelative(-10); }
            else if (e.key === "ArrowRight" || k === "l") { e.preventDefault(); seekRelative(10); }
            else if (e.key === "ArrowUp") {
                e.preventDefault();
                video.volume = Math.min(1, video.volume + 0.05);
                video.muted = false;
                updateVolumeIcons();
                showHud(`🔊 ${Math.round(video.volume * 100)}%`);
            } else if (e.key === "ArrowDown") {
                e.preventDefault();
                video.volume = Math.max(0, video.volume - 0.05);
                updateVolumeIcons();
                showHud(`🔊 ${Math.round(video.volume * 100)}%`);
            } else if (k === "m") {
                video.muted = !video.muted;
                updateVolumeIcons();
                showHud(video.muted ? "🔇 Muted" : "🔊 Unmuted");
            } else if (k === "f") {
                toggleFullscreen();
            } else if (k === "c") {
                toggleSubtitlesOrPickFile();
            } else if (k === "n") {
                if (state.videoIndex < state.videoPlaylist.length - 1) loadVideoAtIndex(state.videoIndex + 1);
            } else if (k === "b") {
                if (state.videoIndex > 0) loadVideoAtIndex(state.videoIndex - 1);
            } else if (k === "p") {
                els.playlistDrawer.classList.toggle("hidden");
            } else if (k === "i") {
                els.vidPipBtn.click();
            } else if (e.key === ">") {
                const idx = SPEEDS.findIndex((s) => s > video.playbackRate);
                if (idx !== -1) setPlaybackSpeed(SPEEDS[idx]);
            } else if (e.key === "<") {
                const slower = SPEEDS.filter((s) => s < video.playbackRate);
                if (slower.length) setPlaybackSpeed(slower[slower.length - 1]);
            } else if (e.key === "?") {
                els.shortcutsPopover.classList.toggle("hidden");
            }
            return;
        }

        // Photo gallery shortcuts
        if (!els.imageModal.classList.contains("hidden")) {
            if (e.key === "Escape") closeImageGallery();
            else if (e.key === "ArrowRight") stepGallery(1);
            else if (e.key === "ArrowLeft") stepGallery(-1);
            else if (e.key === "+" || e.key === "=") { state.imgZoom = Math.min(5, state.imgZoom + 0.4); applyImgTransform(); }
            else if (e.key === "-") { state.imgZoom = Math.max(0.5, state.imgZoom - 0.4); applyImgTransform(); }
            else if (e.key.toLowerCase() === "r") { state.imgRotate = (state.imgRotate + 90) % 360; applyImgTransform(); }
            return;
        }

        // Doc / Connect modal Escape
        if (e.key === "Escape") {
            if (!els.docModal.classList.contains("hidden")) closeDocViewer();
            else if (!els.connectModal.classList.contains("hidden")) closeConnectModal();
            else if (els.sidebar.classList.contains("open")) closeMobileSidebar();
            return;
        }

        // Focus search with '/'
        if (e.key === "/" && !typing) {
            e.preventDefault();
            els.searchBox.focus();
        }
    });

    // Close speed dropdown on outside click
    document.addEventListener("click", (e) => {
        if (!e.target.closest(".speed-menu-wrap")) {
            els.speedMenu.classList.add("hidden");
        }
    });

    /* =========================================
       POPSTATE HANDLER (PHONE / BROWSER BACK)
    ========================================= */
    window.addEventListener("popstate", (e) => {
        state.isRestoringHistory = true;
        try {
            const target = e.state || parseHashState();
            const targetOverlay = target.overlay || null;

            // Close any open overlays that are not the active history entry
            if (targetOverlay !== "prompt" && !els.promptModal.classList.contains("hidden")) {
                hidePromptUI(null);
            }
            if (targetOverlay !== "video" && !els.videoModal.classList.contains("hidden")) {
                hideVideoPlayerUI();
            }
            if (targetOverlay !== "image" && !els.imageModal.classList.contains("hidden")) {
                hideImageGalleryUI();
            }
            if (targetOverlay !== "doc" && !els.docModal.classList.contains("hidden")) {
                hideDocViewerUI();
            }
            if (targetOverlay !== "connect" && !els.connectModal.classList.contains("hidden")) {
                hideConnectModalUI();
            }
            if (targetOverlay !== "sidebar" && els.sidebar.classList.contains("open")) {
                hideMobileSidebarUI();
            }

            // Restore underlying view if it changed
            if (!isSameView(buildViewState(), target)) {
                state.tab = target.tab || "files";
                state.currentPath = target.path || "";
                state.mediaFolderFilter = target.mediaFolderFilter || "";
                state.searchQuery = target.searchQuery || "";
                els.searchBox.value = state.searchQuery;
                els.clearSearchBtn.classList.toggle("hidden", !state.searchQuery);
                updateActiveTabUI();
                loadCurrentView();
            }
        } finally {
            state.isRestoringHistory = false;
        }
    });

    /* =========================================
       INIT
    ========================================= */
    const initial = parseHashState();
    state.tab = initial.tab;
    state.currentPath = initial.path;
    state.mediaFolderFilter = initial.mediaFolderFilter;
    state.searchQuery = initial.searchQuery;
    els.searchBox.value = state.searchQuery;
    els.clearSearchBtn.classList.toggle("hidden", !state.searchQuery);
    updateActiveTabUI();
    pushViewHistory({ replace: true });

    loadServerInfo();
    loadCurrentView();
})();
