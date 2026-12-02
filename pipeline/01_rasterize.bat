@echo off
REM Run in OSGeo4W Shell, in the folder holding contours.parquet
REM (MAPI contour lines from over.org.il, dataset 45197489-1ecf-4698-846f-2cbe2c010889)
ogr2ogr -f GPKG contours_itm.gpkg contours.parquet -t_srs EPSG:2039 -dialect SQLite -sql "SELECT CAST(height55 AS REAL) AS h, geometry FROM contours" -nln contours
gdal_rasterize -a h -tr 10 10 -a_nodata -32768 -ot Float32 -co COMPRESS=DEFLATE -co PREDICTOR=3 -co TILED=YES -co BIGTIFF=YES contours_itm.gpkg dem_raw_10m.tif
gdal_rasterize -a h -tr 5 5 -te 170000 645000 195000 680000 -a_nodata -32768 -ot Float32 -co COMPRESS=DEFLATE -co PREDICTOR=3 -co TILED=YES contours_itm.gpkg dem_raw_gushdan_5m.tif
