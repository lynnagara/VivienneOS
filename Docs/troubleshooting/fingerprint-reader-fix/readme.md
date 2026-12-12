# Fingerprint reader (Goodix 27c6:5395)

Some Dell laptops have a Goodix fingerprint reader that Debian doesn't support: the Dell XPS 15 7590 and 9570, XPS 15 9575, XPS 13 7390 2-in-1 and XPS 13 9305. GNOME shows no Fingerprint Login option, and `fprintd-list "$USER"` finds no devices.

This page adds a community driver to libfprint (the library behind fprintd). It was tested on a Dell XPS 15 7590 running VivienneOS.

It isn't in the installer on purpose: the driver is third-party code (it runs inside fprintd as root and handles the sensor's encryption), not reviewed by Debian or the libfprint project, and building it needs about 1 GB of build packages.

## Check you have this reader

```bash
lsusb | grep -E '27c6:(5335|5385|5395)'
```

If this prints nothing, this page isn't for your laptop. Readers that Debian already supports work without any of this: enrol a finger in Settings.

## 1. Install the build packages

Run these in the VivienneOS mode (Private session forgets them at shutdown), as `admin`.

```bash
sudo apt install git build-essential meson ninja-build pkg-config libglib2.0-dev libgusb-dev libopencv-dev libssl-dev libpixman-1-dev libgudev-1.0-dev fprintd libpam-fprintd
```

The last two build packages (pixman and gudev) let libfprint keep all its normal drivers, so other fingerprint readers still work when the stick boots on another PC.

## 2. Get the sources

Both go in one folder, `~/Downloads/fingerprint-reader-fix/` (`git clone` creates it).

The driver, by AndyHazz:

```bash
git clone https://github.com/AndyHazz/goodix53x5-libfprint.git ~/Downloads/fingerprint-reader-fix/goodix53x5-libfprint
```

libfprint itself, at version 1.94.10 (the driver's patch is written for that version; newer versions changed the file it edits):

```bash
git clone https://gitlab.freedesktop.org/libfprint/libfprint.git ~/Downloads/fingerprint-reader-fix/libfprint
```

```bash
cd ~/Downloads/fingerprint-reader-fix/libfprint && git checkout v1.94.10
```

You'll see a note about "detached HEAD". That's normal.

## 3. Add the driver to libfprint

```bash
~/Downloads/fingerprint-reader-fix/goodix53x5-libfprint/install.sh ~/Downloads/fingerprint-reader-fix/libfprint
```

**You should see** "Meson integration patch applied." and then "Done." If it says "MANUAL STEPS REQUIRED", the libfprint version doesn't match: check step 2.

## 4. Build

```bash
cd ~/Downloads/fingerprint-reader-fix/libfprint && meson setup builddir --prefix=/usr -Ddrivers=default -Dudev_hwdb=disabled -Dudev_rules=disabled -Dintrospection=false -Dinstalled-tests=false -Ddoc=false
```

**You should see** a summary whose Drivers list includes `goodix53x5`, ending with "Found ninja".

```bash
ninja -C ~/Downloads/fingerprint-reader-fix/libfprint/builddir
```

**You should see** the count reach the end (for example `[150/150]`) with no "FAILED". A warning from OpenCV's `logger.h` is harmless.

## 5. Install

This replaces Debian's libfprint with the one you built:

```bash
sudo ninja -C ~/Downloads/fingerprint-reader-fix/libfprint/builddir install
```

Hold Debian's package, so an update doesn't put its copy (without the driver) back:

```bash
sudo apt-mark hold libfprint-2-2
```

Mark the libraries the new libfprint uses as wanted. apt only installed them for the build packages, so without this, removing those (or the automatic clean-up in `routine-update`, which runs `apt-get autoremove`) would delete them and break the reader:

```bash
sudo apt-mark manual libopencv-core410 libopencv-features2d410 libopencv-flann410 libopencv-imgproc410 libgusb2 libgudev-1.0-0 libpixman-1-0
```

```bash
sudo systemctl restart fprintd
```

## 6. Check it

```bash
fprintd-list "$USER"
```

**You should see:**

```
found 1 devices
...
User admin has no fingers enrolled for Goodix HTK32 Fingerprint Sensor.
```

## 7. Enrol a finger

Open **Settings > System > Users**, pick your account, and turn on **Fingerprint Login** (click Unlock first if asked). Choose a finger and press and lift it on the sensor until it's done. The sensor is small, so shift your finger slightly each press to cover the edges.

Lock the screen (Super+L) and touch the sensor: it should unlock. The login screen works the same way.

Each account enrols its own fingers. Enrolled fingers are kept in `/var/lib/fprint`: saved in the VivienneOS mode, used but not added to in Private sessions.

From the terminal instead: `fprintd-enroll`, then `fprintd-verify` to test.

### Use it for sudo and admin prompts (optional)

GNOME's login and lock screens use the fingerprint as soon as a finger is enrolled. To also use it for `sudo` and other password prompts:

```bash
sudo pam-auth-update --enable fprintd
```

## Tidy up (optional)

The build packages take about 800 MB of saved-changes space and aren't needed once the driver works. The libraries the driver needs were marked as wanted in step 5, so this leaves them in place. (`libssl-dev` stays: Debian's `npm`, which the installer uses, depends on it.)

```bash
sudo apt remove --autoremove libopencv-dev libglib2.0-dev libgusb-dev libgudev-1.0-dev libpixman-1-dev meson ninja-build
```

Then check the reader still shows your finger:

```bash
fprintd-list "$USER"
```

To rebuild later (driver updates), install the step 1 packages again first.

## Keeping it working

- **Updates:** `routine-update` skips libfprint while it's held, so Debian's own libfprint fixes don't arrive. To pick up driver fixes, update the driver and rebuild:

  ```bash
  git -C ~/Downloads/fingerprint-reader-fix/goodix53x5-libfprint pull && ~/Downloads/fingerprint-reader-fix/goodix53x5-libfprint/install.sh ~/Downloads/fingerprint-reader-fix/libfprint
  ```

  then run the `ninja` build and `sudo ninja ... install` from steps 4 and 5 again, and restart fprintd. If you did the tidy-up, install the step 1 packages first.
- **New stick:** the driver lives in your saved changes, not the system image. After building a new stick (or wiping persistence), do this page again. Keep `~/Downloads/fingerprint-reader-fix/libfprint` if you want to skip steps 2 to 4.
- **Private session:** works, because it reads your saved changes.

## Undo

Put Debian's libfprint back:

```bash
sudo apt-mark unhold libfprint-2-2
```

```bash
sudo apt install --reinstall libfprint-2-2
```

```bash
sudo systemctl restart fprintd
```

If you turned on fingerprint for sudo: `sudo pam-auth-update --disable fprintd`.
