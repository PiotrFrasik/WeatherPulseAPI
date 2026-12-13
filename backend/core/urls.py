from django.conf import settings
from django.urls import include, path
from django.views.generic import RedirectView
from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerView

urlpatterns = [
    # path('admin/', admin.site.urls),
    path("api/weather/", include("weather.urls")),
]

# Swagger UI and the OpenAPI schema are for developers only: served with DEBUG=True, absent in production.
if settings.DEBUG:
    urlpatterns += [
        path("", RedirectView.as_view(url="/api/docs/", permanent=False)),
        path("api/", RedirectView.as_view(url="/api/docs/", permanent=False)),
        path("api/schema/", SpectacularAPIView.as_view(), name="schema"),
        path("api/docs/", SpectacularSwaggerView.as_view(url_name="schema"), name="swagger-ui"),
    ]
