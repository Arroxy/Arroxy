// The formats FFmpeg may read a file on disk as.  FFmpeg tells a file's format
// from its content, whatever its name says, and some formats are lists of other
// files, which it then opens wherever they are.  A file a site served is only
// ever read as itself, so every command that opens one names these formats.

// By FFmpeg's names (`ffmpeg -demuxers`), checked against 8.1 and 9.0; one name
// of a format that has several is enough (`mov` is MP4, M4A and 3GP too, and
// AVIF and HEIC).  Never listed: a format whose content names other files or
// addresses (`concat`, `dash`, `hls`, `imf`, `sdp` and the like); `vobsub` opens
// only the `.sub` beside it, by its own name.  A new downloader or
// container whose files are of another format adds it here, or none of them
// can be read.
const formats: ReadonlyArray<string> = [
  // Containers of picture and sound.
  ..."mov matroska mpegts mpeg avi flv live_flv kux asf asf_o ogg mxf rm ivr nut nuv wtv ty dv gxf nsv ivf swf vivo bink smk flic dhav".split(
    " ",
  ),
  // Sound alone.
  ..."mp3 aac loas flac wav w64 aiff caf au ac3 eac3 ac4 dts dtshd truehd mlp amr amrnb amrwb ape tta tak wv mpc mpc8 shn oma dsf iff xwma voc sox gsm adx iamf aa dss qcp qoa mmf vqf nistsphere libopenmpt libgme".split(
    " ",
  ),
  // A picture stream with no container.
  ..."h264 hevc vvc av1 obu m4v mpegvideo mjpeg vc1 h263 dirac yuv4mpegpipe".split(" "),
  // Images, still and moving: thumbnails, covers and posts.
  ..."image2 jpeg_pipe jpegls_pipe jpegxl_pipe jpegxl_anim j2k_pipe png_pipe apng gif gif_pipe webp_pipe webp_anim bmp_pipe tiff_pipe qoi_pipe psd_pipe ppm_pipe pgm_pipe pbm_pipe pam_pipe pfm_pipe pcx_pipe dds_pipe exr_pipe hdr_pipe dpx_pipe sgi_pipe sunrast_pipe xbm_pipe xpm_pipe ico".split(
    " ",
  ),
  // Subtitles.
  ..."srt ass webvtt sup vobsub".split(" "),
];

/**
 * The options that hold FFmpeg or ffprobe to reading a file as one of these
 * formats; they stand before its `-i`, or before ffprobe's file.  FFmpeg says
 * `Format not on whitelist` of a file it refuses for them.
 */
export const ONLY_ITSELF: ReadonlyArray<string> = ["-format_whitelist", formats.join(",")];
