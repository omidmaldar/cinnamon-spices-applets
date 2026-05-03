const Applet = imports.ui.applet;
const Clutter = imports.gi.Clutter;
const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;
const Soup = imports.gi.Soup;
const Main = imports.ui.main;
const ModalDialog = imports.ui.modalDialog;
const PopupMenu = imports.ui.popupMenu;
const St = imports.gi.St;
const Util = imports.misc.util;

const UUID = "Mint-Unsplash-Background@omidmaldar";
const PICSUM_BASE = "https://picsum.photos";
const PICSUM_INFO = "https://picsum.photos/id/%ID%/info";
const BG_SCHEMA = "org.cinnamon.desktop.background";
const BG_KEY = "picture-uri";
const BG_OPT_KEY = "picture-options";
const MIN_W = 1280, MIN_H = 720;
const MAX_W = 3840, MAX_H = 2160;

let _httpSession;
if (Soup.MAJOR_VERSION === 2) {
    _httpSession = new Soup.SessionAsync();
    Soup.Session.prototype.add_feature.call(_httpSession, new Soup.ProxyResolverDefault());
} else {
    _httpSession = new Soup.Session();
}

function ensureDir(path) {
    const dir = Gio.File.new_for_path(path);
    if (!dir.query_exists(null)) {
        dir.make_directory_with_parents(null);
    }
    return path;
}

function decodeBytes(data) {
    if (typeof data === "string") return data;
    if (data instanceof Uint8Array || Array.isArray(data)) {
        return imports.byteArray.toString(data);
    }
    return String(data);
}

function hostnameFromUrl(url) {
    if (!url) return "";
    const m = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]+)/i.exec(url);
    return m ? m[1] : "";
}

function isSafeHttpUrl(url) {
    return typeof url === "string" && /^https?:\/\/[^\s'"`$\\]+$/i.test(url);
}

function MyApplet(orientation, panel_height, instance_id) {
    this._init(orientation, panel_height, instance_id);
}

MyApplet.prototype = {
    __proto__: Applet.IconApplet.prototype,

    _init: function(orientation, panel_height, instance_id) {
        Applet.IconApplet.prototype._init.call(this, orientation, panel_height, instance_id);

        this.cacheDir = ensureDir(GLib.get_user_cache_dir() + "/" + UUID);
        this.stateDir = ensureDir(GLib.get_user_state_dir() + "/" + UUID);
        this.wallpaperPath = this.cacheDir + "/wallpaper";
        this.previousWallpaperPath = this.cacheDir + "/previous-wallpaper";
        this.statePath = this.stateDir + "/state.json";

        this._busy = false;
        this._pendingRequest = null;
        this._imageEpoch = 0;
        this._state = this._loadState();

        this.set_applet_icon_name("unsplash");
        this._buildContextMenu();
        this._applyTooltipForCurrent();
        this._migrateFromV1();
    },

    _migrateFromV1: function() {
        const installDir = imports.ui.appletManager.appletMeta[UUID].path;
        const legacyPath = installDir + "/background";
        const currentUri = this._getCurrentUri();
        if (!currentUri || currentUri.indexOf("file://" + installDir) !== 0) {
            return;
        }
        try {
            const src = Gio.File.new_for_path(legacyPath);
            if (!src.query_exists(null)) {
                return;
            }
            const dst = Gio.File.new_for_path(this.wallpaperPath);
            src.copy(dst, Gio.FileCopyFlags.OVERWRITE, null, null);
            this._setUri("file://" + this.wallpaperPath);
        } catch (e) {
            global.logError("[" + UUID + "] v1 migration failed: " + e);
        }
    },

    _buildContextMenu: function() {
        this._aboutImageItem = new PopupMenu.PopupIconMenuItem(
            _("About this wallpaper"), "dialog-information", St.IconType.SYMBOLIC);
        this._aboutImageItem.connect("activate", () => this._showAboutImage());
        this._applet_context_menu.addMenuItem(this._aboutImageItem);

        this._applet_context_menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._undoItem = new PopupMenu.PopupIconMenuItem(
            _("Go back to previous wallpaper"), "edit-undo", St.IconType.SYMBOLIC);
        this._undoItem.connect("activate", () => this._undo());
        this._applet_context_menu.addMenuItem(this._undoItem);

        this._restoreItem = new PopupMenu.PopupIconMenuItem(
            _("Restore original wallpaper"), "document-revert", St.IconType.SYMBOLIC);
        this._restoreItem.connect("activate", () => this._restoreOriginal());
        this._applet_context_menu.addMenuItem(this._restoreItem);

        this._refreshMenuSensitivity();
    },

    _refreshMenuSensitivity: function() {
        const hasPrev = !!(this._state && this._state.previousUri);
        const hasOrig = !!(this._state && this._state.originalUri);
        const hasAttribution = !!(this._state && this._state.currentImage
            && this._state.currentImage.author);
        this._undoItem.setSensitive(hasPrev);
        this._restoreItem.setSensitive(hasOrig);
        this._aboutImageItem.setSensitive(hasAttribution);
    },

    _applyTooltipForCurrent: function() {
        const img = this._state && this._state.currentImage;
        if (img && img.author) {
            this.set_applet_tooltip(_("Photo by") + " " + img.author);
        } else {
            this.set_applet_tooltip(_("Click here to change wallpaper"));
        }
    },

    _loadState: function() {
        try {
            const [ok, contents] = GLib.file_get_contents(this.statePath);
            if (!ok) return {};
            return JSON.parse(decodeBytes(contents)) || {};
        } catch (e) {
            return {};
        }
    },

    _saveState: function() {
        try {
            GLib.file_set_contents(this.statePath, JSON.stringify(this._state));
        } catch (e) {
            global.logError("[" + UUID + "] could not save state: " + e);
        }
    },

    _getCurrentUri: function() {
        try {
            const settings = new Gio.Settings({ schema: BG_SCHEMA });
            return settings.get_string(BG_KEY);
        } catch (e) {
            return "";
        }
    },

    on_applet_clicked: function() {
        if (this._busy) return;
        this._busy = true;
        this._imageEpoch++;
        this.set_applet_tooltip(_("Fetching a fresh wallpaper…"));
        this._snapshotBeforeChange();
        this._fetchFromUrl(this._buildPicsumUrl(), this._imageEpoch);
    },

    _snapshotBeforeChange: function() {
        const currentUri = this._getCurrentUri();
        const ourUri = "file://" + this.wallpaperPath;

        if (!this._state.originalUri && currentUri && currentUri !== ourUri) {
            this._state.originalUri = currentUri;
        }

        if (currentUri === ourUri) {
            try {
                const src = Gio.File.new_for_path(this.wallpaperPath);
                if (src.query_exists(null)) {
                    const dst = Gio.File.new_for_path(this.previousWallpaperPath);
                    src.copy(dst, Gio.FileCopyFlags.OVERWRITE, null, null);
                    this._state.previousUri = "file://" + this.previousWallpaperPath;
                    this._state.previousImage = this._state.currentImage || null;
                }
            } catch (e) {
                global.logError("[" + UUID + "] could not snapshot previous wallpaper: " + e);
            }
        } else if (currentUri) {
            this._state.previousUri = currentUri;
            this._state.previousImage = null;
        }

        delete this._state.currentImage;
        this._saveState();
    },

    _buildPicsumUrl: function() {
        const [w, h] = this._detectResolution();
        return PICSUM_BASE + "/" + w + "/" + h + "?random=" + GLib.get_monotonic_time();
    },

    _detectResolution: function() {
        try {
            const monitor = Main.layoutManager.primaryMonitor;
            if (monitor && monitor.width && monitor.height) {
                const scale = global.ui_scale || 1;
                let w = Math.round(monitor.width * scale);
                let h = Math.round(monitor.height * scale);
                w = Math.max(MIN_W, Math.min(MAX_W, w));
                h = Math.max(MIN_H, Math.min(MAX_H, h));
                return [w, h];
            }
        } catch (e) { /* fall through */ }
        return [2560, 1440];
    },

    _fetchFromUrl: function(url, epoch) {
        this._httpGet(url, (err, body, headers) => {
            if (epoch !== this._imageEpoch) return;
            if (err) { this._fail(err); return; }
            const picsumId = headers ? headers.picsumId : null;
            this._writeAndApply(body, picsumId, epoch);
        });
    },

    _httpGet: function(url, callback) {
        const request = Soup.Message.new("GET", url);
        if (!request) { callback(_("Invalid URL")); return; }
        this._pendingRequest = request;

        const extractHeaders = (msg) => {
            const headers = { picsumId: null };
            try {
                const respHeaders = Soup.MAJOR_VERSION === 2
                    ? msg.response_headers
                    : msg.get_response_headers();
                if (respHeaders && respHeaders.get_one) {
                    headers.picsumId = respHeaders.get_one("Picsum-ID");
                } else if (respHeaders && respHeaders.get) {
                    headers.picsumId = respHeaders.get("Picsum-ID");
                }
            } catch (e) { /* best-effort */ }
            return headers;
        };

        if (Soup.MAJOR_VERSION === 2) {
            _httpSession.queue_message(request, (session, message) => {
                if (this._pendingRequest !== request) return;
                this._pendingRequest = null;
                if (message.status_code !== 200) {
                    callback(_("Download failed") + " (" + message.status_code + ")");
                    return;
                }
                callback(null, message.response_body.flatten().get_data(),
                    extractHeaders(message));
            });
        } else {
            _httpSession.send_and_read_async(request, Soup.MessagePriority.NORMAL, null, (session, result) => {
                if (this._pendingRequest !== request) return;
                this._pendingRequest = null;
                try {
                    if (request.get_status() !== 200) {
                        callback(_("Download failed") + " (" + request.get_status() + ")");
                        return;
                    }
                    const bytes = session.send_and_read_finish(result);
                    callback(null, bytes.get_data(), extractHeaders(request));
                } catch (e) {
                    callback(_("Network error"));
                }
            });
        }
    },

    _fetchPicsumMetadata: function(id, epoch) {
        const url = PICSUM_INFO.replace("%ID%", encodeURIComponent(id));
        const request = Soup.Message.new("GET", url);
        if (!request) return;

        const handle = (bytes) => {
            if (epoch !== this._imageEpoch) return;
            try {
                const info = JSON.parse(decodeBytes(bytes));
                this._state.currentImage = {
                    id: String(info.id || id),
                    author: info.author || "",
                    url: info.url || "",
                    width: Number(info.width) || 0,
                    height: Number(info.height) || 0
                };
                this._saveState();
                this._applyTooltipForCurrent();
                this._refreshMenuSensitivity();
            } catch (e) { /* silently give up on attribution */ }
        };

        if (Soup.MAJOR_VERSION === 2) {
            _httpSession.queue_message(request, (session, message) => {
                if (message.status_code === 200) {
                    handle(message.response_body.flatten().get_data());
                }
            });
        } else {
            _httpSession.send_and_read_async(request, Soup.MessagePriority.LOW, null, (session, result) => {
                try {
                    if (request.get_status() !== 200) return;
                    const bytes = session.send_and_read_finish(result);
                    handle(bytes.get_data());
                } catch (e) { /* silently give up */ }
            });
        }
    },

    _writeAndApply: function(data, picsumId, epoch) {
        try {
            const file = Gio.File.new_for_path(this.wallpaperPath);
            const stream = file.replace(null, false, Gio.FileCreateFlags.NONE, null);
            let offset = 0;
            const total = data.length;
            while (offset < total) {
                offset += stream.write(offset === 0 ? data : data.slice(offset), null);
            }
            stream.close(null);
            this._setUri("file://" + this.wallpaperPath);
        } catch (e) {
            this._fail(_("Could not save wallpaper"));
            return;
        }
        delete this._state.currentImage;
        this._saveState();
        this._applyTooltipForCurrent();
        this._refreshMenuSensitivity();
        this._busy = false;

        if (picsumId) {
            this._fetchPicsumMetadata(picsumId, epoch);
        }
    },

    _setUri: function(uri) {
        const settings = new Gio.Settings({ schema: BG_SCHEMA });
        settings.set_string(BG_KEY, uri);
        if (settings.get_string(BG_OPT_KEY) === "none") {
            settings.set_string(BG_OPT_KEY, "zoom");
        }
        Gio.Settings.sync();
        settings.apply();
    },

    _undo: function() {
        if (this._busy || !this._state.previousUri) return;
        const targetUri = this._state.previousUri;
        const targetImage = this._state.previousImage || null;
        try {
            this._setUri(targetUri);
        } catch (e) {
            this._fail(_("Could not restore wallpaper"));
            return;
        }
        this._imageEpoch++;
        if (targetImage) {
            this._state.currentImage = targetImage;
        } else {
            delete this._state.currentImage;
        }
        delete this._state.previousUri;
        delete this._state.previousImage;
        this._saveState();
        this._applyTooltipForCurrent();
        this._refreshMenuSensitivity();
    },

    _restoreOriginal: function() {
        if (this._busy || !this._state.originalUri) return;
        try {
            this._setUri(this._state.originalUri);
        } catch (e) {
            this._fail(_("Could not restore wallpaper"));
            return;
        }
        this._imageEpoch++;
        delete this._state.currentImage;
        this._saveState();
        this._applyTooltipForCurrent();
        this._refreshMenuSensitivity();
    },

    _showAboutImage: function() {
        const img = this._state && this._state.currentImage;
        if (!img || !img.author) return;
        this._openAboutDialog(img);
    },

    _openUrl: function(url) {
        if (!isSafeHttpUrl(url)) return;
        try {
            Gio.app_info_launch_default_for_uri(url, global.create_app_launch_context());
        } catch (e) {
            try {
                Util.spawnCommandLine("xdg-open \"" + url + "\"");
            } catch (e2) {
                global.logError("[" + UUID + "] could not open URL: " + e2);
            }
        }
    },

    _openAboutDialog: function(img) {
        const dialog = new ModalDialog.ModalDialog();

        const body = new St.BoxLayout({ vertical: true });
        body.set_style("padding: 16px 20px 12px 20px; spacing: 6px; min-width: 320px;");

        const title = new St.Label({ text: _("About this wallpaper") });
        title.set_style("font-size: 1.05em; font-weight: bold; padding-bottom: 6px;");
        body.add_actor(title);

        const authorLine = new St.Label({ text: _("Photo by") + " " + img.author });
        authorLine.set_style("font-size: 1em;");
        body.add_actor(authorLine);

        if (img.width && img.height) {
            const sizeLine = new St.Label({
                text: img.width + " × " + img.height + " " + _("px")
            });
            sizeLine.set_style("opacity: 0.7; font-size: 0.85em;");
            body.add_actor(sizeLine);
        }

        dialog.contentLayout.add_actor(body);

        const hasUrl = img.url && isSafeHttpUrl(img.url);
        const buttons = [];

        if (hasUrl) {
            const host = hostnameFromUrl(img.url);
            const viewLabel = host
                ? _("View photo page") + "  (" + host + ")"
                : _("View photo page");
            buttons.push({
                label: viewLabel,
                action: () => {
                    this._openUrl(img.url);
                    dialog.close();
                },
                default: true,
                key: Clutter.KEY_Return
            });
        }

        buttons.push({
            label: _("Close"),
            action: () => dialog.close(),
            key: Clutter.KEY_Escape
        });

        dialog.setButtons(buttons);

        const compactStyle =
            "padding: 4px 14px; font-size: 0.9em; min-height: 0;";
        dialog.dialogLayout.buttonLayout.get_children().forEach((btn) => {
            const existing = btn.get_style() || "";
            btn.set_style(existing + compactStyle);
        });

        dialog.open(global.get_current_time());
    },

    _fail: function(reason) {
        global.logError("[" + UUID + "] " + reason);
        this._applyTooltipForCurrent();
        Main.notify(_("Mint Unsplash Background"), reason);
        this._busy = false;
    },

    on_applet_removed_from_panel: function() {
        this._pendingRequest = null;
    }
};

function main(metadata, orientation, panel_height, instance_id) {
    return new MyApplet(orientation, panel_height, instance_id);
}
