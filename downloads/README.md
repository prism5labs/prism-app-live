# Android shell — never public

`prism.apk` here is Prism's real native WebView shell v2, copied in
Dec 13, 2026. Same package (`com.prism5labs.prism`) and release
certificate as the retired TWA, higher version code.

This directory is deliberately outside `public/`: the server's static
handler only reads `public/`, so there is no static URL for the APK.
The one way to it is `GET /api/download/android`, which requires a
signed-in Prism account. Do not move the APK into `public/`, and do
not exclude this directory from the Docker image.
