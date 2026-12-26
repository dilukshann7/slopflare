**Install:** download `Slopflare-Setup-0.5.1.exe` below and run it, or press the update button in Slopflare 0.5. The installer is not signed, so Windows shows "Windows protected your PC". Choose **More info**, then **Run anyway**.

Many small files now go to and from R2 much faster, because they no longer wait for each other.

**R2**
- Downloads of several files save up to 16 at the same time. In a test with 60 small files and a slow answer for each, this took 0.4 seconds instead of 4.7.
- Uploads send up to 8 small files at the same time. The same test took 1.4 seconds instead of 9.2.
- With more than 200 files, 6 go at the same time
- Files that fail are still listed in their order, and can be tried again as before

Large files take about as long as before, because there the speed of your connection counts.

**Good to know:** the app was tested against a mock of Cloudflare's API and not with every kind of account. Start with a "View only" token, and try changes on something unimportant first.
