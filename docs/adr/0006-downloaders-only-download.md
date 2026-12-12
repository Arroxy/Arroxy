---
status: accepted
---

# Downloaders only download

A downloader only gets what the planner picked, as the site serves it, and every change to the files is a Media pass run by a processor, which makes no network request. Processing inside a downloader would make a result depend on which downloader got it, so each feature exists once and works for every downloader and every file. Since processors make no requests, no route, sign-in or cooldown rule reaches them.
