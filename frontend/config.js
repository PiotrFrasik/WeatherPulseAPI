// WeatherPulse frontend configuration. Edit per environment.
window.WEATHERPULSE_CONFIG = {
  // Base URL of the Django API (without a trailing slash).
  // Relative to the page, so the same files work at / and under a prefix such as /weatherpulse/,
  // as long as the web server forwards <page path>api/ to Django.
  // For a frontend on another domain use the absolute URL, e.g. 'https://example.com/api/weather',
  // and allow that origin on the backend with django-cors-headers.
  apiBase: 'api/weather',

  // Link to the Swagger UI in the top bar, e.g. 'api/docs/'. Empty hides the link;
  // the backend serves the docs only with DEBUG=True.
  docsUrl: '',

  // A station counts as up to date when GET /latest/?hours=<freshHours> returns it.
  freshHours: 3,

  // IMGW station codes shown as cards on the dashboard.
  watched: [
    '352200375', // Warszawa-Okęcie
    '350190566', // Kraków-Balice
    '354180155', // Gdańsk-Świbno
    '351160424', // Wrocław-Strachowice
    '352160330', // Poznań-Ławica
    '349190625', // Zakopane
  ],
};
