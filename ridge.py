"""Ridge regression: predict a price by adding up weighted inputs."""

import numpy as np


def fit(inputs, prices, penalty):
    """Learn from past hours. Return (intercept, weights).

    inputs:  2-D numpy array, a row per hour and a column per input. Scale the
             inputs before calling this, but don't assume they average exactly 0.
    prices:  1-D numpy array, the real price for each row.
    penalty: 0 or more. Bigger means smaller weights. It must not shrink the
             intercept.

    intercept is one number. weights is a 1-D numpy array, one per input.
    """
    input_means = inputs.mean(axis=0)
    price_mean = prices.mean()
    X = inputs - input_means
    y = prices - price_mean
    weights = np.linalg.solve(X.T @ X + penalty * np.eye(X.shape[1]), X.T @ y)
    intercept = price_mean - input_means @ weights
    return intercept, weights


def predict(inputs, intercept, weights):
    """Return a 1-D numpy array with one predicted price per row of inputs."""
    return intercept + inputs @ weights
