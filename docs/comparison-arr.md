# Perceptor vs el stack *arr, SickChill y Stremio

Foto al 2026-12-10 (`v0.9.0-rc9`, con `154` aprobada y en curso). Reemplaza la foto del 2026-10-29
(`v0.6.0-rc1`, después de `109`). Las capacidades de los competidores salen de sus features
públicas, no están medidas; volver a chequear antes de citarlas.

**Tesis.** En el stack *arr el release descargado *es* el archivo final, así que toda su complejidad
va a *elegir* un release (perfiles de calidad, custom formats, upgrades). En Perceptor el release es
materia prima y el producto es la salida normalizada: elegir el release importa menos y los upgrades
no existen a propósito.

**La música tensiona la tesis.** En video la normalización sube el valor del archivo (AV1, pistas
curadas, HDR preservado). En música la conversión es solo hacia abajo (`127`): un stream de YouTube
a ~130 kbps nunca llega a FLAC. El techo de calidad lo pone la fuente, así que elegir el release
vuelve a importar, que es justo lo que la tesis decía que no. Lo que Perceptor normaliza en música
son los metadatos y el archivado (catálogo, ediciones, tags, portada, carpetas), no el audio.

## Qué cambió desde la foto anterior

- 45 specs nuevas (`108`–`154`): 26 de música (`125`–`154`, salvo `133`–`135` y `137`) y 19 de
  video, subtítulos, seguridad y operación.
- Ninguna de las seis brechas de la foto anterior tiene spec todavía (passthrough por título,
  seeding, notificaciones, espacio en disco, GPU, numeración absoluta). El paso 1 de aquel plan
  (freeze) no ocurrió: entró la música entera.
- Subtítulos dejó de depender de un solo proveedor: Subdivx además de OpenSubtitles (`121`),
  detección de variante latina/España (`118`), búsqueda con reemplazo (`119`), subida manual
  (`124`), offset automático (`113`).
- Seguridad: API key de qBittorrent en lugar del whitelist (`104`), keys de terceros solo como
  Settings (`133`), seed sin promoción por nombre (`134`), `torrentCompleted` verificado (`135`).

## Mapeo de roles

| Función | Ecosistema *arr | Perceptor |
| :-- | :-- | :-- |
| Pedidos / descubrimiento | Jellyseerr / Overseerr | Búsqueda TMDB + música en `/search`, billboard, `/lists` (`109`), links de Spotify (`129`, `152`) |
| Películas | Radarr | `movies/`, `acquire_movies` (`076`) |
| Series | Sonarr / SickChill | `shows/`, `acquire_episodes` (`073`), season packs (`059`) |
| Música | Lidarr (+ plugins Tubifarry / slskd, Soularr) | `music/` + contenedor `music` (`125`–`154`) |
| Metadatos de música | Servidor de metadatos de Lidarr sobre MusicBrainz (o nuLMD/Limbo autohospedados) | Apple Music (iTunes) > MusicBrainz > Discogs, consultados directo (`140`, `142`) |
| Tags / archivado de música | beets, MusicBrainz Picard | `music-file` en el `worker` (`128`, `136`, `138`, `144`, `153`) |
| Indexadores | Prowlarr | El mismo Prowlarr, con FlareSolverr pre-registrado y alta in-app (`112`) |
| Cliente de descarga | qBittorrent, Transmission, Deluge, SABnzbd, NZBGet… | Solo qBittorrent; yt-dlp para YouTube Music (`126`) |
| Transcode | Tdarr / Unmanic | `worker`, integrado (video y conversión de música) |
| Subtítulos | Bazarr | `101`–`124` (OpenSubtitles + Subdivx, ffsubsync, incrustado en el mkv) |
| Servidor de medios | Jellyfin / Plex / Navidrome, externo | Jellyfin / Plex, externo, reconciliación en ambos sentidos (`069`) |
| Calendario | Radarr / Sonarr / Lidarr | `/calendar` (`062`, `093`, música desde `145`) |

## Resumen por eje — video y general

Leyenda: ✅ más fuerte · ➖ comparable / otro trade-off · ❌ más débil o ausente.
Tipo de ❌: **real** (pega en la tesis o en el uso), **alcance** (declarable fuera), **tiempo** (no lo
arregla código).

| Eje | Referencia del lado *arr | Hoy | Δ vs `109` | Notas |
| :-- | :-- | :-- | :-- | :-- |
| Selección de release | Radarr/Sonarr: perfiles de calidad, custom formats, upgrades, RSS, blocklist | ➖ | = | `candidateRank` del servidor, veto de cine (`036`), ventanas de estreno con piso de calidad (`076`), carrera multi-fuente (`087`/`091`), auto-acquire por dueño (`109`). Sin upgrades (deliberado), sin RSS, sin blocklist |
| Normalización de salida | Tdarr: flows genéricos, GPU, nodos, toda la biblioteca | ✅ | ↑ | Lo de antes más MPEG-2/SD entrelazado y anamórfico (`115`), detección de idioma de audio sin tag (`122`) y de variante de español (`110`), tags de procedencia agrupados (`123`), veredictos persistidos en Redis (`111`) |
| Throughput de encode | Tdarr: GPU (NVENC/QSV/VAAPI), N nodos | ❌ real | = | Solo CPU, un `worker` (lease de `054`); solo lo que entra |
| Seguridad del encode | Tdarr: health checks | ❌ real | = | Sin passthrough por título, sin chequeo de duración/streams antes de limpiar. `137` permite codificar sin el audio original por título, que no es lo mismo |
| Curaduría de pistas | Plugins de Tdarr (reglas manuales) | ✅ | ↑ | `051`, `070`, `102`, más variantes de audio y subtítulo por contenido (`110`, `118`) |
| Subtítulos | Bazarr: decenas de proveedores, scoring, upgrades, sidecars | ➖ | ↑ | Dos proveedores con cadena por idioma (`121`), reemplazo (`119`), subida (`124`), offset auto (`113`). Sigue sin upgrades ni barrido programado (cuota de OpenSubtitles) |
| Manejo de series | Sonarr v4: anime, numeración absoluta, TheXEM, monitoreo fino | ❌ alcance | = | `SxxEyy`, solo TMDB |
| Pedidos / usuarios | Jellyseerr/Overseerr: aprobaciones, cuotas, SSO; el *arr es monousuario | ➖ | = | Multiusuario de punta a punta, también en música; sin aprobación, cuotas ni SSO |
| Seeding / trackers privados | Radarr/Sonarr/Lidarr: hardlinks, seed hasta ratio/tiempo | ❌ real | = | El torrent se detiene al completar (`095`), también en música (`131`) |
| Usenet | SABnzbd / NZBGet | ❌ alcance | = | Nada |
| Notificaciones | *arr: Discord, Telegram, ntfy, Apprise, webhooks | ❌ real | = | Nada. Con YouTube bloqueando (`149`) y tres catálogos que pueden no contestar, pesa más que antes |
| API externa / ecosistema | REST + API key; LunaSea, Homarr, Notifiarr, Recyclarr | ❌ alcance | = | GraphQL + JWT, sin codegen, no es API pública |
| Listas de importación | Trakt, IMDb, watchlist de Plex, TMDB, Spotify | ➖ | ↑ | Listas públicas de TMDB (`109`) y playlists públicas de Spotify (`129`) |
| Instalación / operación | 6–8 contenedores cableados a mano, keys copiadas entre apps | ✅ | ↑ | Un `install.sh`, un login (`061`), keys generadas (`104`), indexadores sin salir de la app (`112`), keys de terceros como Settings (`133`), multi-arch (`083`) |
| Madurez | Más de 10 años (Lidarr ~8), comunidades grandes | ❌ tiempo | ↓ | ~4,5 meses, alpha cerrada, un mantenedor; la superficie creció más rápido que la verificación (ver abajo) |

**Marcador video/general:** 3 ✅ · 4 ➖ · 8 ❌ (4 reales, 3 alcance, 1 tiempo). Igual que en `109`:
las mejoras fueron dentro de ejes que ya se ganaban o empataban.

## Resumen por eje — música (contra Lidarr y sus satélites)

La referencia no es Lidarr solo: el setup típico es Lidarr + Tubifarry (YouTube, Soulseek vía slskd)
+ beets o Picard para tags + Navidrome o Jellyfin para escuchar. Los plugins de Lidarr viven en la
rama `plugins` y el equipo de Lidarr no los revisa ni los respalda.

| Eje | Referencia del lado *arr | Hoy | Notas |
| :-- | :-- | :-- | :-- |
| Catálogo y metadatos | Lidarr: su propio servidor de metadatos sobre MusicBrainz, con caídas largas (2025) y reconstrucción de caché; alternativas autohospedadas (nuLMD, Limbo) | ✅ | Tres catálogos consultados directo y unidos (`140`, `142`), ediciones Apple + MusicBrainz (`148`), dedup de álbumes con alias (`150`), refresco de discografía (`145`), compilaciones y artistas por pista en curso (`154`). Sin un servidor intermedio que se pueda caer |
| Fuentes de adquisición | Lidarr: torrent y Usenet; YouTube y Soulseek solo por plugin | ➖ | YouTube Music integrado con scoring medido (`126`, `139`) y pacing/reintentos ante bloqueos (`149`), torrent con álbumes compartidos y CUE (`131`, `132`, `141`), subida (`147`). Sin Soulseek, que es donde está el lossless raro, ni Usenet |
| Calidad de la fuente / upgrades | Lidarr: perfiles (FLAC > MP3 320 > …), upgrade automático hasta el cutoff | ❌ real | El ranking de torrents por formato existe (`131`), pero el flujo principal es YouTube (lossy) y nada sube de lossy a lossless solo. El reemplazo de álbum (`147`) es manual. Acá la tesis no protege: la conversión es solo hacia abajo |
| Tags, portada y archivado | Lidarr: tags básicos; casi todos agregan beets o Picard | ✅ | Tags completos con créditos, ISRC, ids MusicBrainz, géneros por votos (`128`, `138`), portada cuadrada recodificada (`153`), procedencia `PERCEPTOR_*` (`136`), retag y edición de géneros (`144`), limpieza segura (`146`), tres layouts de carpeta. Es lo que en *arr hace una herramienta aparte |
| Import de archivos a pistas | Lidarr: matching por distancia contra un release; import manual frecuente | ➖ | Duración + número o título, sin adivinar ante ambigüedad, imágenes FLAC + `.cue` cortadas (`141`), selector de archivos para torrents con varios álbumes (`132`). Sin experiencia en vivo suficiente para decir que es mejor |
| Monitoreo de artistas / nuevos lanzamientos | Lidarr: artista monitoreado, álbum nuevo buscado y bajado solo | ❌ real | `refresh_artists` (`145`) registra discografía nueva pero nunca adquiere; no hay aviso ni descarga de un lanzamiento nuevo. El boceto `docs/spec/music/M8-new-release-watch.md` existe sin spec |
| Listas | Lidarr: listas de Spotify (con OAuth), Last.fm, MusicBrainz, sync periódico | ➖ | Playlists, álbumes y temas de Spotify sin OAuth (`129`, `152`), match compartido y corregible; máximo 100 entradas y Sync solo manual |
| Dependencia de terceros | Servidor de metadatos de Lidarr; plugins sin respaldo | ➖ | YouTube (bot checks, yt-dlp fijado, cookies `149`), API pública de iTunes sin contrato, página embed de Spotify scrapeada. Frágil distinto, no menos |

**Marcador música:** 2 ✅ · 4 ➖ · 2 ❌, ambas reales.

**Marcador total:** 5 ✅ · 8 ➖ · 10 ❌ (6 reales, 3 alcance, 1 tiempo).

## Verificación

Con `grep` sobre todos los `spec.md` hoy hay 779 de 1938 ACs sin tildar (en la foto de `109` eran
244 de 1084 según `docs/spec/pending-acs.md`; la cifra exacta la da `bin/pending-acs`). En dos
meses se sumaron ~850 ACs y la deuda sin verificar se triplicó. Las specs de música tienen pasadas
en vivo parciales con un solo usuario; varias ACs esperan un segundo usuario o datos que la base de
dev no tiene.

## SickChill, Stremio y las herramientas sueltas de música

| | SickChill | Stremio | spotDL / yt-dlp a mano | Perceptor |
| :-- | :-- | :-- | :-- | :-- |
| Modelo | Gestor de series todo-en-uno | Streaming vía add-ons + debrid | Script: link de Spotify → YouTube → mp3 | Todo-en-uno: adquirir → normalizar → biblioteca |
| Conserva un archivo | Sí, tal como salió | No | Sí, lossy | Sí, normalizado (video) / archivado y taggeado (música) |
| Transcode | No | No | Sí, a mp3/opus | Sí, AV1 + Opus; música solo hacia abajo |
| Tiempo hasta ver/escuchar | Descarga | Instantáneo | Descarga | Descarga + encode/conversión |
| Riesgo de dependencia | Poca actividad upstream | Debrid y add-ons | YouTube y Spotify | TMDB, indexadores, YouTube, Apple, MusicBrainz |
| Eje vs Perceptor | "Un solo stack" sin normalización | Consumir vs poseer | El mismo flujo de YouTube sin catálogo, ediciones ni biblioteca | Poseer, curado |

## Brechas ordenadas por impacto

| # | Brecha | Por qué importa | Estado |
| :-- | :-- | :-- | :-- |
| 1 | Passthrough por título + chequeo de sanidad del encode antes de limpiar | El transcode es irreversible; una heurística mala no tiene salida | Sin spec (igual que en `109`) |
| 2 | Notificaciones (Apprise / webhook) | Con dos tipos de contenido y cinco servicios externos, las fallas silenciosas se multiplicaron | Sin spec, nada en el código |
| 3 | Nuevos lanzamientos de artistas seguidos, con adquisición opt-in | Es la razón de ser de Lidarr; sin esto la música es manual | Boceto M8, sin spec |
| 4 | Subir un álbum de lossy a lossless (YouTube → torrent FLAC) | En música la fuente es el techo de calidad; hoy solo se reemplaza a mano (`147`) | Sin spec; choca con "sin upgrades" y requiere decisión |
| 5 | Política de seeding | Trackers privados inusables, en video y en música (donde los trackers privados son la norma para lossless) | Sin spec; como mínimo documentarlo |
| 6 | Control de espacio en disco | Nada chequea espacio libre; FLAC y Blu-ray lo hacen más probable | Sin spec |
| 7 | Encode por GPU o segundo worker | Throughput; además la conversión de música comparte el único `worker` | Requiere decisión (`024`, `054`) |
| 8 | Numeración absoluta de anime | `[Group] Show - 1047` nunca matchea `SxxEyy` | Sin spec |
| 9 | Soulseek como fuente | Donde está el lossless que no hay en torrents públicos | Sin spec; evaluar como alcance |

**No se persigue a propósito:** perfiles de calidad, custom formats, upgrades de video — contradicen
la tesis. La brecha 4 es la excepción que hay que decidir explícitamente: en música un "upgrade"
estrecho (lossy → lossless, una vez, nunca entre dos lossless) no contradice la tesis, porque ahí la
normalización no puede compensar la fuente.

## Plan de acción

Estabilizar primero. La foto anterior pedía un freeze y no se hizo; el costo se ve en la verificación.

| Paso | Qué | Resultado esperado |
| :-- | :-- | :-- |
| 1 | **Cerrar `154` y congelar.** Nada nuevo de música hasta el release final; decidir si `105` (traducción) y `120` (Draft) se cierran o se pausan | La superficie deja de crecer |
| 2 | **Pasada en vivo con dos usuarios.** `install.sh` limpio, una película, una temporada, un álbum por YouTube, uno por torrent con `.cue` y una playlist de Spotify, con un segundo usuario real | Las ACs que esperan "un segundo usuario" o "un pipeline completo" se tildan de a decenas |
| 3 | **Spec corta: seguridad del encode** (brecha 1) | Lo único irreversible queda cubierto |
| 4 | **Spec corta: notificaciones** (brecha 2) | Bloqueos de YouTube, catálogos caídos y encodes fallidos se ven en el momento |
| 5 | **Release final 0.9.0.** Revertir que `latest` en GHCR apunte a una RC | `latest` vuelve a significar estable |
| 6 | **Decisiones sin código.** Upgrade lossy → lossless en música (brecha 4), seeding (5), GPU/segundo worker (7), Soulseek (9) | Cada una pasa a spec o a "fuera de alcance" escrito |
| 7 | **Spec: nuevos lanzamientos** (brecha 3) desde el boceto M8, tras la alpha | La música pasa de catálogo manual a automatización comparable con Lidarr |

**Postergado salvo que la alpha lo pida:** Usenet, API pública, numeración absoluta de anime,
espacio en disco si la pasada en vivo no lo vuelve urgente.
