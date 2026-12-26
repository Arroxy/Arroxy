---
status: accepted
---

# Running tools are told their share of the speed limit

One speed limit holds for all downloads together because the core shares it out among the running tools and changes each one's share while it runs, through an add-on inside yt-dlp and gallery-dl that takes the place of their own rate. Each tool's own limit is fixed at its start, so a download alone got only a part, and starting tools again for a new share asks the site again each time and loses what a site can't continue. A local proxy that every download passes through would hold FFmpeg's transfers too, but puts a new part between each download and its site. The price is that the add-on leans on inner parts of two tools, so each new version of them is tested with it, and a tool it doesn't fit keeps the share it began with.
