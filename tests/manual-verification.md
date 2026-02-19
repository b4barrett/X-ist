# Manual Verification Checklist

## 1) Injection and baseline behavior
- Load unpacked extension from `/Users/b/Downloads/x-feed-filter`.
- Open `https://x.com/home` and confirm extension popup status reports `Active on this page`.
- Confirm posts begin scanning within 2 seconds without manual refresh.

## 2) Live timeline updates
- Scroll home feed continuously for at least 20 seconds.
- Confirm newly loaded posts are labeled/dimmed/hidden within ~500ms to 2s.
- Navigate to another X page and back to home, then verify filtering still applies.

## 3) Filter modes
- Set mode to `Dim`: flagged posts should blur/fade and show a fixed top overlay label.
- Confirm Dim mode does not collapse or expand the post layout.
- Set mode to `Label`: flagged posts should show label but not blur.
- Set mode to `Hide`: flagged posts should collapse to `Filtered post • Show`.
- Click `Show` in both Label and Hide modes and confirm one-click restore.

## 4) Settings propagation
- Change sensitivity and category toggles in popup.
- Click `Rescan now` and confirm feed updates without page reload.
- Add a handle to whitelist and verify posts from that handle stop being filtered.

## 5) Resilience and fallback
- Open popup on a non-X page and confirm status shows the fallback message.
- Return to x.com and confirm `Rescan now` succeeds and status returns to active.

## 6) Keyword/topic blocking
- Add `polymarket` (or another topic) in `Blocked Topics / Keywords`.
- Click `Rescan now` and verify posts containing that topic are immediately filtered.
- Click `Show` on one filtered post and confirm it stays visible until content changes.
