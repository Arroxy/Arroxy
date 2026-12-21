# Keyframes of real videos

`0e3GPea1Tyg-394.json`: captured 2026-12-19 from YouTube's video `0e3GPea1Tyg` ("$456,000 Squid Game In Real Life!", 25:41), its 144p AV1 format 394 fetched alone with yt-dlp 2026.11.23 (`yt-dlp -f 394`). Its keyframes are the picture's frame times read with Arroxy's FFmpeg build 9.0.2-39 (`ffprobe -v error -select_streams 0 -skip_frame nokey -show_entries frame=pts_time -of csv=p=0 v394.mp4`), in ms. `duration` is the file's, in ms (`ffprobe -show_entries format=duration`). `segments` are SponsorBlock's sponsor and self-promotion segments of the video that day (`https://sponsor.ajay.app/api/skipSegments?videoID=0e3GPea1Tyg&categories=["sponsor","selfpromo"]`), in ms.

Arroxy itself reads keyframes from the packets' key flags (`ffprobe -show_entries packet=pts,flags`); on this file that gives the same 961 times.
