# The supplier's image with one file replaced, so that no postcode reaches the logs.
# How to build, test and move to a new supplier version: ../README.md, "Our image".
FROM idealpostcodes/postcodes.io:release-20.1.0@sha256:d88bccb2c713488d7bf49e6be367dac216793de35796157f6a3b5c252da59f3d
COPY logger.js /app/dist/config/logger.js
