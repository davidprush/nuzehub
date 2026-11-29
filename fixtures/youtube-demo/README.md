# Offline demo: `brain youtube` with fixtures (Second Brain 1.4.0)

Runs the real CLI end to end with no network: a synthetic channel (`UCfixtureDemo00000000000`, two videos) and a synthetic
playlist (`PLfixtureDemo000001`, two videos, one without captions). Every id, title and caption line here is made up;
nothing came from YouTube.

```zsh
cd ~
D=${TMPDIR:-/tmp}/sb-youtube-demo; rm -rf $D; mkdir -p $D/vault $D/data
print "SB_VAULT=$D/vault\nSB_DATA_DIR=$D/data" > $D/config.env
export SB_CONFIG=$D/config.env SB_YT_CONFIG=$D/youtube.toml SB_YT_OFFLINE=1 SB_YT_FIXTURES=<repo>/examples/youtube-demo
<repo>/bin/brain youtube add UCfixtureDemo00000000000
<repo>/bin/brain youtube sync                 # discovers 2 videos, fetches captions, writes 2 notes
<repo>/bin/brain youtube grab "https://www.youtube.com/playlist?list=PLfixtureDemo000001"   # one-off playlist
<repo>/bin/brain youtube sync                 # again: nothing changes (idempotent)
<repo>/bin/brain youtube status
find $D/vault -name "*.md"
```

`SB_YT_FIXTURES` only works together with `SB_YT_OFFLINE=1`, so fixture data never mixes with live requests.
