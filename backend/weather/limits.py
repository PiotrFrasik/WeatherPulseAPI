"""Plausible value ranges for WeatherMeasurement fields.

Readings outside these ranges are sensor errors and are stored as None.
"""

from datetime import timedelta

# Max gap between the ground and air reading times; older ground readings are stale.
DIFFERENCE_TIME = timedelta(hours=3)

LIMITS = {
    "ground_temp": (-40, 70),
    "air_temp": (-50, 50),
    "humidity": (0, 100),
    "wind_speed": (0, 60),
    "rainfall": (0, 60),
}


def value_in_range_or_none(value, field_name):
    """Return value if it lies within the field's limits (or the field has none), otherwise None."""
    if value is None:
        return None
    if field_name not in LIMITS:
        return value
    low, high = LIMITS[field_name]
    return value if low <= value <= high else None
