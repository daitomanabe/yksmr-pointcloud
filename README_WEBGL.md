# WebGL version

This folder now includes a browser/WebGL port of the original openFrameworks point-cloud sketch.

Run it with a local static server from this directory:

```sh
python3 -m http.server 8027
```

Then open:

```text
http://localhost:8027/
```

The page uses `bin/data/depth.bin`, extracted from the legacy `bin/data/depth.tiff` in the same byte layout that the original C++ code copied into its `float depth[176 * 144]` array.

Controls:

- Drag to rotate.
- Scroll to zoom.
- Use the TOF DEPTH faders to tune depth mix, z-depth scale, color-map range/gamma, color source, and point size.
- `Color source` blends between `dvCam.tiff` color at the left and the generated depth colormap at the right.
- `Colormap` includes `tokyo`, `jet`, `magma`, `viridis`, `plasma`, `inferno`, `turbo`, `coolwarm`, `gray`, and `fire`.
