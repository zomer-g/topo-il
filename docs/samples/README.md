# Sample route files

Test files for the route-file import (`static/js/tracks.js`, `static/js/trackfiles.js`). Not served by the app.

- `sataf-hike.gpx`: GPX track with two segments, a route (rte) and three waypoints with Hebrew names.
- `carmel.kml`: KML with a LineString, a MultiGeometry (two lines and a point), a gx:Track and Placemark points.
- `ramon.kmz`: zipped KML (deflate) with a second, non-KML entry.
- `galilee.geojson`: FeatureCollection with a LineString, a Polygon (shown as its outline) and points (`name` and `title`).
- `broken.gpx`, `empty.kml`: error cases (bad XML, nothing to show).
- `outside-alps.gpx`: outside the map area. `sinai-edge.geojson`: on the map but outside the elevation model.

Flight mode (`static/js/flightfiles.js`):

- `flight-ramon-glider.gpx`: a track with `ele` well above the ground (offers "use the heights from the file").
- `flight-soreq-alt.kml`: two LineStrings, one with `absolute` altitudes, one on the ground (the longest is picked, the other offered).
- `flight-tabor-tour.kml`: a Google Earth tour (gx:FlyTo with Camera) circling Mount Tabor at 800 m, looking at the summit: becomes a closed path looking at one point, 950 km/h from the FlyTo durations.
- `flight-arbel-lookat.kml`: a tour of LookAt views heading along the path, `relativeToGround`: becomes a forward-looking path with tilt 25°.

A very long track (150,000 points) for the simplification path is easy to generate; it is not kept here.
