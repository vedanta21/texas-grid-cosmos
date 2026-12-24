"""Score predictions against the real prices. Lower is better for both scores."""


def mean_absolute_error(actual, predicted):
    """Return the average size of the misses, in $/MWh.

    actual and predicted are pandas Series of prices, in the same row order.
    """
    return (actual - predicted).abs().mean()


def relative_error(actual, model, simple_guess):
    """Return the model's error divided by the simple guess's error.

    Below 1 means the model beats the simple guess.
    """
    return mean_absolute_error(actual, model) / mean_absolute_error(actual, simple_guess)
