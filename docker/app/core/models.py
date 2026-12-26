"""Pydantic models for request/response validation."""

from __future__ import annotations

from pydantic import BaseModel, Field


class DownloadRequest(BaseModel):
    """Start a download for selected episodes of an arc."""
    arc_title: str
    episode_nums: list[int]
    source: str = Field(default="onepace", pattern="^(onepace|muhn)$")
    version: str = "English Subtitles"
    quality: str = "1080p"
    # With a Dub picked: also take the subtitled release of episodes that
    # have no dub yet. Off means those are skipped.
    allow_subs: bool = False
    # Also take episodes that don't exist in the picked quality in the one
    # they do come in. Off means those are skipped. Doesn't apply to what
    # allow_subs brings in: that comes in whatever quality there is.
    allow_other_quality: bool = True


class DownloadStatus(BaseModel):
    id: str
    arc_title: str
    status: str  # queued | downloading | done | error | cancelled
    progress: float = 0.0       # 0.0 - 1.0
    speed: str = ""
    current_file: str = ""
    current_idx: int = 0
    total_files: int = 0
    error: str | None = None
    # Finished, but not everything asked for came down (skipped episodes,
    # files that couldn't be organized). Shown as "done with warnings".
    warnings: list[str] = []


class SettingsPayload(BaseModel):
    version: str | None = None
    quality: str | None = None
    organize: bool | None = None
    # SABnzbd (Usenet hand-off)
    sabnzbd_url: str | None = None
    sabnzbd_api_key: str | None = None
    sabnzbd_category: str | None = None
    # qBittorrent (torrent hand-off)
    qbittorrent_url: str | None = None
    qbittorrent_user: str | None = None
    qbittorrent_pass: str | None = None
    qbittorrent_category: str | None = None
    # NZBGeek (Usenet indexer)
    nzbgeek_url: str | None = None
    nzbgeek_api_key: str | None = None


class DownloadEstimate(BaseModel):
    """Server-side accurate size estimate for a planned download."""
    total_bytes: int = 0
    matched: int = 0
    missing: int = 0
    # Episodes that only exist subtitled although a Dub was picked. Not
    # included in the figures above; added to them when allow_subs is on.
    sub_only: int = 0
    sub_only_bytes: int = 0
    # Episodes that don't exist in the picked quality, counted by the
    # quality they come in instead, e.g. {"720p": 3}. Included in the figures
    # above; the first is taken off again when allow_other_quality is off.
    other_quality: dict[str, int] = {}
    other_quality_bytes: int = 0
    sub_only_other_quality: dict[str, int] = {}


class UsenetSendRequest(BaseModel):
    """Queue selected episodes' NZBs into SABnzbd."""
    arc_title: str
    episode_nums: list[int]
    quality: str = "1080p"


class TorrentSendRequest(BaseModel):
    """Queue selected magnet links into qBittorrent."""
    magnets: list[str]


class SendResult(BaseModel):
    sent: int = 0
    failed: int = 0
    messages: list[str] = []
