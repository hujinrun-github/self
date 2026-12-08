These tiny media fixtures are generated test signals, not personal media. They
exercise container sniffing and protected byte-range/HEAD delivery. Audio is a
0.12-second 440 Hz sine wave; video is two black 64 x 64 frames.

Generated with FFmpeg from `lavfi` (`sine=frequency=440:duration=0.12`, mono,
8 kHz; `color=c=black:s=64x64:r=10:d=0.2`) using PCM WAV, libmp3lame, AAC/M4A,
libopus/Ogg, libopus/WebM, libx264/MP4 and MOV, and libvpx/WebM. Keeping real
compressed container bytes guards against accidental MP3 sync matches inside
MP4, Ogg or WebM data.
