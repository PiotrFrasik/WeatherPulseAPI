// WeatherPulse frontend configuration. Edit per environment.
window.WEATHERPULSE_CONFIG = {
  // Base URL of the Django API (without a trailing slash).
  // A relative path works when one server (e.g. nginx) serves this folder and forwards /api/ to Django.
  // For a frontend on another domain use the absolute URL, e.g. 'https://weatherpulseapi.onrender.com/api/weather',
  // and allow that origin on the backend with django-cors-headers.
  apiBase: '/api/weather',

  // Link to the Swagger UI in the top bar.
  docsUrl: '/api/docs/',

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
