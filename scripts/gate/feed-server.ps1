# Serves a folder's files at /feed/ on 127.0.0.1 as an update feed, for the gate's Windows
# machines: the installer of an update ends every Arroxy.exe it finds, so a feed served by the
# app's own binary in Node mode (journey.mjs --serve-feed, as elsewhere) would be ended with it.
# Arguments: <folder> <port>.  Writes feed.ready into the folder once it listens, and serves,
# with the Range requests a resumed download makes, until its connection ends.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath $args[0]).ProviderPath.TrimEnd('\')
$port = $args[1]
$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://127.0.0.1:$port/")
$listener.Start()
Set-Content -LiteralPath (Join-Path $root 'feed.ready') -Value "http://127.0.0.1:$port/feed/"
while ($listener.IsListening) {
  $context = $listener.GetContext()
  $response = $context.Response
  $stream = $null
  try {
    $path = [Uri]::UnescapeDataString($context.Request.Url.AbsolutePath)
    $file = $null
    if ($path.StartsWith('/feed/')) {
      $file = [IO.Path]::GetFullPath((Join-Path $root $path.Substring(6)))
    }
    if ($null -eq $file -or -not $file.StartsWith($root + '\') -or -not [IO.File]::Exists($file)) {
      $response.StatusCode = 404
    } else {
      $stream = [IO.File]::OpenRead($file)
      $start = 0
      $end = $stream.Length - 1
      $range = $context.Request.Headers['Range'] -match '^bytes=(\d+)-(\d*)$'
      if ($range) {
        $start = [long]$Matches[1]
        if ($Matches[2] -ne '') { $end = [long]$Matches[2] }
      }
      if ($start -gt $end -or $end -ge $stream.Length) {
        $response.StatusCode = 416
        $response.Headers.Add('Content-Range', "bytes */$($stream.Length)")
        $stream.Close()
        $stream = $null
        continue
      }
      if ($range) {
        $response.StatusCode = 206
        $response.Headers.Add('Content-Range', "bytes $start-$end/$($stream.Length)")
      }
      $response.ContentLength64 = $end - $start + 1
      $stream.Position = $start
      $buffer = New-Object byte[] 1048576
      $left = $end - $start + 1
      while ($left -gt 0) {
        $n = $stream.Read($buffer, 0, [Math]::Min($buffer.Length, $left))
        if ($n -le 0) { break }
        $response.OutputStream.Write($buffer, 0, $n)
        $left -= $n
      }
    }
  } catch {
    # A path no file can have answers 404; a request that went away is let go, and the next one is served.
    try { if (-not $response.SendChunked -and $response.StatusCode -eq 200) { $response.StatusCode = 404 } } catch {}
  } finally {
    if ($null -ne $stream) { $stream.Close() }
    try { $response.Close() } catch {}
  }
}
