"""Tests for the scores, using three made-up hours you can check by hand.

    hour   actual   model   simple guess
    1      30       32      20
    2      40       36      45
    3      50       56      59
"""

import pandas as pd
import pytest

from score import mean_absolute_error, relative_error

ACTUAL = pd.Series([30.0, 40.0, 50.0])
MODEL = pd.Series([32.0, 36.0, 56.0])
SIMPLE_GUESS = pd.Series([20.0, 45.0, 59.0])


def test_error_of_the_model():
    assert mean_absolute_error(ACTUAL, MODEL) == pytest.approx(4)


def test_error_of_the_simple_guess():
    assert mean_absolute_error(ACTUAL, SIMPLE_GUESS) == pytest.approx(8)


def test_relative_error():
    assert relative_error(ACTUAL, MODEL, SIMPLE_GUESS) == pytest.approx(0.5)
