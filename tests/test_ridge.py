"""Tests for ridge regression, using four made-up hours you can check by hand.

    hour   demand   wind   price
    1      -1       -1     30
    2      -1        1     10
    3       1       -1     50
    4       1        1     30

Both inputs are already scaled: they average 0 and are always 1 away from it.
"""

import numpy as np
import pytest

from ridge import fit, predict

INPUTS = np.array([[-1.0, -1.0], [-1.0, 1.0], [1.0, -1.0], [1.0, 1.0]])
PRICES = np.array([30.0, 10.0, 50.0, 30.0])


def test_no_penalty_fits_the_prices_exactly():
    intercept, weights = fit(INPUTS, PRICES, penalty=0)
    assert intercept == pytest.approx(30)
    assert weights == pytest.approx([10, -10])


def test_a_penalty_of_4_halves_the_weights_but_not_the_intercept():
    intercept, weights = fit(INPUTS, PRICES, penalty=4)
    assert intercept == pytest.approx(30)
    assert weights == pytest.approx([5, -5])


def test_a_huge_penalty_predicts_the_average_price():
    intercept, weights = fit(INPUTS, PRICES, penalty=1e12)
    assert intercept == pytest.approx(30)
    assert weights == pytest.approx([0, 0], abs=1e-6)


def test_moving_an_input_changes_only_the_intercept():
    # Add 10 to demand in every hour. Nothing real changed, so the weights stay
    # the same and the intercept makes up the difference: 30 - 10 x 5 = -20.
    moved = INPUTS + np.array([10.0, 0.0])
    intercept, weights = fit(moved, PRICES, penalty=4)
    assert weights == pytest.approx([5, -5])
    assert intercept == pytest.approx(-20)


def test_predict_adds_up_the_weighted_inputs():
    # 30 + 5 x 1 - 5 x (-1) = 40, and 30 + 5 x 2 - 5 x 0 = 40, and 30 with no inputs.
    new_hours = np.array([[1.0, -1.0], [2.0, 0.0], [0.0, 0.0]])
    predicted = predict(new_hours, 30.0, np.array([5.0, -5.0]))
    assert predicted == pytest.approx([40, 40, 30])
