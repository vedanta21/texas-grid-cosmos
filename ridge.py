"""Ridge regression: predict a price by adding up weighted inputs."""


def fit(inputs, prices, penalty):
    """Learn from past hours. Return (intercept, weights).

    inputs:  2-D numpy array, a row per hour and a column per input. Scale the
             inputs before calling this, but don't assume they average exactly 0.
    prices:  1-D numpy array, the real price for each row.
    penalty: 0 or more. Bigger means smaller weights. It must not shrink the
             intercept.

    intercept is one number. weights is a 1-D numpy array, one per input.
    """
    raise NotImplementedError("Write fit")


def predict(inputs, intercept, weights):
    """Return a 1-D numpy array with one predicted price per row of inputs."""
    raise NotImplementedError("Write predict")
