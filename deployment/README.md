# Inbest postcodes.io: what runs and how to refresh the data

**Production does not run the application code in this repository.** Deployment
`postcodes-api` (namespace `production`, service `postcodesio`) runs upstream's
published image `idealpostcodes/postcodes.io:release-<version>` with one file
replaced, built from `image/` (next section). The manifests here are the live ones.

Callers: welfare and cmsApi (`http://postcodesio.production.svc.cluster.local`,
public `https://postcodes.inbest.ai`), councilTaxBands (water provider gate).

## Our image

Upstream logs the full address of every request, and the address holds the
resident's postcode. `image/logger.js` replaces upstream's `config/logger.js`: it logs
the route pattern (`GET /postcodes/:postcode 200 3.1 ms`), and leaves out successful
health checks. Upstream has no setting for this (TECH-5725).

**A new upstream version needs this image built again**, or the postcodes come back:

1. Set the new version and its digest in `image/Dockerfile`. Compare upstream's new
   `/app/dist/config/logger.js` and `/app/dist/config/renderer.js` with what
   `image/logger.js` expects.
2. Build, test, push (tag: upstream version, then our build number):

   ```sh
   cd deployment/image
   IMAGE=gcr.io/inbestcloud/postcodes-api:<version>-inbest1
   docker build -t $IMAGE .
   docker run --rm -v "$PWD/test.js:/tmp/test.js:ro" $IMAGE node /tmp/test.js   # expect PASS
   docker push $IMAGE
   ```

   The test needs no database. It calls every route that takes a value in its path
   and fails if a postcode reaches the log.
3. Put the tag in `deployment.yml`.

To undo: set the image back to `idealpostcodes/postcodes.io:release-20.1.0`.

## Data

One database per ONS Postcode Directory release, `postcodesiodb_MMYY`, on the shared
`postgres` pod in namespace `default` (Postgres 15, PostGIS). The live one is
`postgres-env-file` (production) key `POSTGRES_DB`, which the app reads as
`POSTGRES_DATABASE`. Live since 2026-11-19: `postcodesiodb_0826` (ONSPD Aug 2026,
upstream 20.1.0).

ONS publishes quarterly (Feb, May, Aug, Nov); upstream publishes a dump a few weeks
later. Its URL is the `latest` file of the matching upstream release; use the image
tag of that same release with it (the schema changes between majors).

## Refresh

1. **Room:** the pod's disk must hold the old and the new database together (a
   release is ~2.8 GB). Check `df -h /var/lib/postgresql/data`; the PVC
   `postgres-pv-claim` can be grown online.
2. **Load into a new database** (never the live one):

   ```sh
   POD=$(kubectl get pods -n default -l app=postgres -o jsonpath='{.items[0].metadata.name}')
   NEW=postcodesiodb_MMYY
   DUMP=https://postcodesio.s3.amazonaws.com/public/postcodesio-<date>.sql.gz   # upstream `latest`
   kubectl exec -n default $POD -- psql -U postgres -c "CREATE DATABASE $NEW"
   kubectl exec -n default $POD -- psql -U postgres -d $NEW -c "CREATE EXTENSION IF NOT EXISTS postgis"
   curl -sS "$DUMP" | gunzip \
     | sed -e '/^\\restrict /d' -e '/^\\unrestrict /d' -e '/^SET transaction_timeout/d' \
     | kubectl exec -i -n default $POD -- psql -U postgres -d $NEW -v ON_ERROR_STOP=1 -q
   ```

   The `sed` drops lines Postgres 15 rejects. The dump carries its own indexes.
   2026-11-19: ~15 minutes, 1,810,364 live + 918,726 terminated postcodes.
3. **Compare** a random sample of live lookups old vs new (run the new release
   locally against the new database through a port-forward). Expect only new
   postcodes and a few ward changes.
4. **Water providers:** rebuild councilTaxBands `water_providers` from the new
   database in the same change: `councilTaxBands/docs/water-providers.md` steps 3–6.
   Never run its validation on all postcodes against the shared pod (435 MiB limit).
5. **Switch, back to back:** swap the water tables; set `POSTGRES_DB` in
   `postgres-env-file` to the new name; `kubectl set image deploy/postcodes-api -n
   production '*=gcr.io/inbestcloud/postcodes-api:<version>-inbest1'` (built as in
   "Our image", never upstream's image directly). Check
   `https://postcodes.inbest.ai/postcodes/SW1A1AA` and the ctbands logs.
6. **Rollback:** the same three steps reversed. Drop the old database and the old
   water table once you are happy (2026-11-19: dropped the same day).
7. **Welfare's bundled files** (`constants/adminDistrictToCode.json`,
   `outcodeToRegion.json`, `outcodeToBrma.json`): check every `admin_district` name
   of the new release maps in `adminDistrictToCode` (a missing name sends
   `code: undefined`). Aug 2026: all mapped.
