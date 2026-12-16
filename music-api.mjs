import QRCode from "qrcode";
import { createExplorer } from "./listenbrainz.mjs";

export function requestError(error) {
  return (
    error.publicMessage ||
    (error.body?.code === -460
      ? "网易云暂时限制了该请求，请稍后再试"
      : "网易云请求失败，请稍后重试")
  );
}

function fail(status, publicMessage) {
  throw Object.assign(Error(publicMessage), { status, publicMessage });
}

// Both clients use the same account state, pagination and playback selection.
export function createMusicApi(ncm, logins, probes, publicJSON) {
  let cookie = "",
    challenge,
    profile,
    restoring,
    savedLogin = logins?.read();
  // Reuse one ordered snapshot per pagination run. A first page (including
  // refresh) always requests a fresh list. Never share it across sign-ins.
  const pages = new Map();
  async function call(name, params = {}, auth = cookie) {
    const { body } = await ncm[name]({
      cookie: auth,
      timeout: 10000,
      ...params,
    });
    if (body.code && body.code !== 200 && name !== "login_qr_check")
      throw { body };
    return body;
  }
  async function identify(auth) {
    const { data } = await call("login_status", {}, auth);
    if (data?.profile === null) return null;
    const user = data?.profile;
    if (!user?.userId || !user.nickname) throw Error();
    return { name: user.nickname, id: user.userId, vip: user.vipType };
  }
  async function restoreLogin(auth) {
    let user;
    try {
      user = await identify(auth);
    } catch (err) {
      // A transient network or service error is not a logout.
      if (savedLogin !== auth) return;
      if (err?.body?.code !== 301) throw err;
    }
    // Logout or a later QR login wins over a pending status request.
    if (savedLogin !== auth) return;
    savedLogin = null;
    if (!user) {
      logins.clear();
      return;
    }
    cookie = auth;
    pages.clear();
    profile = user;
  }
  function number(value) {
    if (!/^\d{1,16}$/.test(String(value))) throw Error();
    return Number(value);
  }
  function credits(artists) {
    return artists.map(({ id, name }) => ({ id, name }));
  }
  function track(t) {
    return {
      id: t.id,
      name: t.name,
      artist: t.ar.map((a) => a.name).join(" / "),
      artists: credits(t.ar),
      album: t.al.name,
      albumId: t.al.id,
      pic: t.al.picUrl,
      dt: t.dt,
    };
  }
  function card(t) {
    return {
      id: t.id,
      name: t.name,
      pic: t.coverImgUrl,
      count: t.trackCount,
      by: t.creator?.nickname,
      owned:
        !!profile && t.creator?.userId === profile.id && t.specialType !== 5,
      favorites:
        !!profile && t.creator?.userId === profile.id && t.specialType === 5,
    };
  }
  const explore = createExplorer(async (keywords) => {
    // The mapping cache is shared, so do not use account-specific results.
    const { result } = await call(
      "cloudsearch",
      { keywords, limit: 10, timeout: 3000 },
      "",
    );
    return (result?.songs ?? [])
      .filter(
        (t) =>
          t.id &&
          t.name &&
          t.ar?.length &&
          t.al?.picUrl &&
          t.dt > 0 &&
          !(t.privilege?.st < 0),
      )
      .map(track);
  }, publicJSON);
  async function run(action, p, changed = () => {}) {
    switch (action) {
      case "service":
        return { name: "Nora", protocol: 2 };
      case "qr": {
        const key = (await call("login_qr_key", {}, "")).data.unikey;
        if (!key) throw Error();
        const token = crypto.randomUUID();
        challenge = { token, key };
        const { data } = await call("login_qr_create", { key }, "");
        return {
          token,
          img: await QRCode.toDataURL(data.qrurl, { width: 240, margin: 2 }),
        };
      }
      case "check": {
        const attempt = challenge;
        if (!attempt || attempt.token !== p.token) return { code: 800 };
        const b = await call("login_qr_check", { key: attempt.key }, "");
        if (b.code === 803) {
          const auth = b.cookie
            ?.split(";")
            .map((v) => v.trim())
            .filter((v) => /^(MUSIC_U|__csrf|NMTID|MUSIC_A|MUSIC_R_T)=/.test(v))
            .join(";");
          if (!auth?.includes("MUSIC_U=")) throw Error();
          const user = await identify(auth);
          if (!user || attempt !== challenge) throw Error();
          savedLogin = null;
          let remembered = false;
          if (logins) {
            try {
              logins.save(auth);
              remembered = true;
            } catch {
              // Never fall back to plaintext or leave a previous account saved.
              logins.clear();
            }
          }
          cookie = auth;
          pages.clear();
          profile = user;
          challenge = null;
          changed();
          return { code: b.code, profile, remembered };
        }
        return { code: b.code, profile };
      }
      case "logout":
        try {
          logins?.clear();
        } catch {
          return fail(500, "未能清除本机登录记录，请重试");
        }
        savedLogin = null;
        cookie = "";
        pages.clear();
        profile = null;
        challenge = null;
        changed();
        return {};
      case "me":
        if (savedLogin) {
          restoring ??= restoreLogin(savedLogin).finally(() => {
            restoring = null;
          });
          try {
            await restoring;
          } catch {
            return fail(503, "暂时无法验证登录状态，稍后自动重试");
          }
        }
        return profile || null;
      case "library": {
        if (!profile) return fail(401, "请重新扫码登录");
        const account = profile;
        const result = [];
        for (let offset = 0; ; offset += 100) {
          const b = await call("user_playlist", {
            uid: account.id,
            limit: 100,
            offset,
          });
          if (profile !== account) return fail(409, "账号已切换");
          result.push(...b.playlist.map(card));
          if (!b.more || !b.playlist.length) break;
        }
        return result;
      }
      case "likes":
        if (!profile) return fail(401, "请先扫码登录");
        return (await call("likelist", { uid: profile.id })).ids ?? [];
      case "like":
      case "create-list":
      case "add-track": {
        if (!profile || p.account !== profile.id)
          return fail(409, "登录账号已变更，请重新打开页面");
        const account = profile;
        const id = p.id == null ? undefined : number(p.id);
        if (action === "like") {
          if (!id || typeof p.like !== "boolean")
            return fail(400, "无效的歌曲操作");
          const result = await call("like", { id, like: String(p.like) });
          if (result.code !== 200) return fail(502, "更新喜欢状态失败");
          changed("likes");
        } else if (action === "create-list") {
          const name = String(p.name ?? "").trim();
          if (!name || name.length > 40)
            return fail(400, "请输入 1 至 40 字的歌单名");
          const result = await call("playlist_create", { name, privacy: 10 });
          if (profile !== account) return fail(409, "账号已切换");
          if (!result.playlist?.id) return fail(502, "创建歌单失败");
          changed("library-change");
          return card(result.playlist);
        } else {
          const pid = number(p.pid);
          if (!id || !pid) return fail(400, "未选择歌曲或歌单");
          const response = await call("playlist_tracks", {
            op: "add",
            pid,
            tracks: String(id),
          }).catch((error) => {
            if (error.body?.code === 502) return fail(409, "歌曲已在歌单中");
            throw error;
          });
          if ((response.body ?? response).code !== 200)
            return fail(502, "添加歌曲失败");
          changed("playlist:" + pid);
        }
        if (account !== profile) return fail(409, "登录账号已变更");
        changed("library-change");
        return { ok: true };
      }
      case "new-albums":
        return (await call("album_newest")).albums.map((a) => ({
          id: a.id,
          name: a.name,
          pic: a.picUrl,
          by: a.artist?.name,
        }));
      case "charts":
        return (await call("toplist")).list.map(card);
      case "discover":
        return (
          await call("top_playlist", { cat: "ACG", limit: 18 })
        ).playlists.map(card);
      case "featured": {
        // Leave room for unavailable tracks even on a first run without history.
        const { songs, privileges } = await call("song_detail", {
          ids: "487527980,557579321,139774,2024056008,28907016,33367332,2112531307,3446954477,1972402597,2676305016,3445419179,1972114668,1846289660,1917030387,1492166843",
        });
        const blocked = new Set(
          privileges?.filter((p) => p.st < 0).map((p) => p.id),
        );
        return songs.filter((t) => !blocked.has(t.id)).map(track);
      }
      case "explore":
        return explore(p).catch(() => []);
      case "similar": {
        const id = number(p.id);
        const { songs } = await call("simi_song", {
          id,
          limit: 20,
          timeout: 5000,
        });
        // This endpoint uses the older song schema.
        return songs
          .filter(
            (t) =>
              t.id &&
              t.id !== id &&
              t.album &&
              t.artists?.length &&
              t.duration > 0 &&
              !(t.privilege?.st < 0),
          )
          .map((t) =>
            track({ ...t, ar: t.artists, al: t.album, dt: t.duration }),
          );
      }
      case "search": {
        const keywords = String(p.q ?? "")
          .trim()
          .slice(0, 100);
        if (p.suggest) {
          if (!keywords) return { suggestions: [] };
          const { result } = await call("search_suggest", {
            keywords,
            type: "mobile",
          });
          const matches = (result?.allMatch ?? [])
            .map((item) => item.keyword?.trim())
            .filter(Boolean);
          return { suggestions: [...new Set(matches)].slice(0, 6) };
        }
        const kind = p.kind ?? "songs";
        const types = { songs: 1, artists: 100, albums: 10, playlists: 1000 };
        if (!Object.hasOwn(types, kind)) return fail(400, "未知搜索分类");
        const offset = number(p.offset ?? 0);
        const { result } = await call("cloudsearch", {
          keywords,
          type: types[kind],
          limit: 60,
          offset,
        });
        const data = result?.[kind] ?? [];
        const items = data.map((item) => {
          if (kind === "songs") return track(item);
          if (kind === "playlists") return card(item);
          return {
            id: item.id,
            name: item.name,
            pic: item.picUrl || item.img1v1Url,
            by: item.artist?.name || item.alias?.[0] || "",
          };
        });
        if (!p.kind) return items;
        const total = result?.[kind.slice(0, -1) + "Count"];
        return {
          items,
          more:
            !!items.length &&
            (total == null
              ? items.length === 60
              : offset + items.length < total),
        };
      }
      case "list": {
        const id = number(p.id);
        const account = profile;
        const start = number(p.offset ?? 0);
        let page = start && pages.get(p.cursor);
        if (!page || page.id !== id || page.expires < Date.now()) {
          const { playlist: l } = await call("playlist_detail", { id });
          if (profile !== account) return fail(409, "账号已切换");
          page = {
            id,
            list: card(l),
            ids: l.trackIds.map((t) => t.id),
            known: new Map(l.tracks.map((t) => [t.id, track(t)])),
            cursor: crypto.randomUUID(),
            expires: Date.now() + 120000,
          };
          if (start + 100 < page.ids.length) {
            if (pages.size >= 4) pages.delete(pages.keys().next().value);
            pages.set(page.cursor, page);
          }
        }
        const ids = page.ids.slice(start, start + 100);
        const { known, cursor, list } = page;
        const missing = ids.filter((id) => !known.has(id));
        if (missing.length)
          for (const t of (
            await call("song_detail", { ids: missing.join(",") })
          ).songs)
            known.set(t.id, track(t));
        if (profile !== account) return fail(409, "账号已切换");
        const more = start + 100 < page.ids.length;
        if (!more) pages.delete(cursor);
        return {
          list,
          tracks: ids.map((id) => known.get(id)).filter(Boolean),
          more,
          cursor: more ? cursor : undefined,
        };
      }
      case "artist": {
        let id = number(p.id || 0);
        // Older cached tracks only have a joined credit. Resolve it against the original song.
        if (!id && p.songId) {
          const { songs } = await call("song_detail", {
            ids: String(number(p.songId)),
          });
          id = songs[0]?.ar.find((a) => a.name === p.name)?.id;
        }
        if (!id && typeof p.name === "string" && p.name.trim()) {
          const { result } = await call("cloudsearch", {
            keywords: p.name.slice(0, 100),
            type: 100,
            limit: 10,
          });
          const exact = result.artists?.filter((a) => a.name === p.name);
          if (exact?.length === 1) id = exact[0].id;
        }
        if (!id) return fail(404, "暂无可确认的歌手资料");
        const [{ artist, hotSongs }, releases] = await Promise.all([
          call("artists", { id }),
          call("artist_album", { id, limit: 50 }).catch(() => null),
        ]);
        return {
          id,
          name: artist.name,
          pic: artist.img1v1Url || artist.picUrl,
          description: artist.briefDesc,
          count: artist.musicSize,
          albumCount: artist.albumSize,
          tracks: hotSongs.map(track),
          albums: releases?.hotAlbums?.map((a) => ({
            id: a.id,
            name: a.name,
            pic: a.picUrl,
            date: a.publishTime,
          })),
        };
      }
      case "artist-songs": {
        const { songs, more } = await call("artist_songs", {
          id: number(p.id),
          offset: number(p.offset ?? 0),
          limit: 100,
          order: "hot",
          crypto: "weapi",
        });
        return {
          tracks: songs.map(track),
          more: !!more && songs.length > 0,
        };
      }
      case "album": {
        let id = number(p.id || 0);
        // Cached tracks from earlier versions have a title but no album ID.
        if (!id && p.songId) {
          const songId = number(p.songId);
          const { songs } = await call("song_detail", { ids: String(songId) });
          id = songs.find((song) => song.id === songId)?.al?.id;
        }
        if (!id) return fail(404, "暂无可确认的专辑资料");
        const { album, songs } = await call("album", { id });
        return {
          id: album.id,
          name: album.name,
          pic: album.picUrl,
          date: album.publishTime,
          artists: credits(album.artists || [album.artist]),
          tracks: songs.map(track),
        };
      }
      case "lyrics": {
        const id = number(p.id);
        const b = await call("lyric_new", { id }).catch(() =>
          call("lyric", { id }),
        );
        return {
          lrc: b.lrc?.lyric,
          yrc: b.yrc?.lyric,
          trans: b.tlyric?.lyric,
          roma: b.romalrc?.lyric,
          yTrans: b.ytlrc?.lyric ?? "",
          yRoma: b.yromalrc?.lyric ?? "",
        };
      }
      case "audio-info":
        return await probes.inspect(p?.probe);
      case "play": {
        const id = number(p.id),
          level = p.level;
        const br = {
          standard: 128000,
          exhigh: 320000,
          lossless: 999000,
          hires: 999000,
        }[level];
        if (typeof br !== "number") throw Error();
        let item,
          fallback = false;
        if (level === "lossless" || level === "hires") {
          // The default transport can fail with -460. Only v1 accepts Hi-Res.
          const web = await call("song_url_v1", { id, level, crypto: "weapi" })
            .then((body) => body.data?.[0])
            .catch(() => null);
          item = web;
          if (
            !web?.url ||
            (profile &&
              (web.freeTrialInfo || !["lossless", "hires"].includes(web.level)))
          ) {
            const legacy = await call("song_url", { id, br })
              .then((body) => body.data?.[0])
              .catch(() => null);
            if (
              legacy?.url &&
              (!web?.url ||
                (!legacy.freeTrialInfo &&
                  (web.freeTrialInfo ||
                    legacy.level === "lossless" ||
                    legacy.br > web.br)))
            ) {
              item = legacy;
              fallback = true;
            }
          }
        } else {
          item = (await call("song_url", { id, br })).data[0];
        }
        if (!item?.url)
          return fail(404, "暂无播放权限或音源不可用，请登录或换一首");
        const url = new URL(item.url);
        if (!/\.(126\.net|163\.com)$/.test(url.hostname)) throw Error();
        url.protocol = "https:";
        return {
          url: url.href,
          level: item.level,
          br: item.br,
          format: item.type,
          sampleRate: Number(item.sr) || undefined,
          probe:
            item.type?.toLowerCase() === "flac"
              ? probes.register(url.href)
              : undefined,
          trial: !!item.freeTrialInfo,
          gain: Number.isFinite(item.gain) ? item.gain : undefined,
          fallback,
        };
      }
      default:
        return fail(404, "未知操作");
    }
  }
  return {
    run,
    get scope() {
      return String(profile?.id ?? "guest");
    },
  };
}
