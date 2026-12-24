"""Power flow: how much power each line of a grid carries.

You can't tell electricity which way to go. It spreads over every path at once, and
takes more of the easier ones. In its simplified form, that comes down to two rules.

1. Every point on the grid has an angle. A line's flow is its strength times the angle
   where it starts minus the angle where it ends. So power runs from high to low.
2. Nothing piles up. What a point puts in is what leaves it over its lines, minus what
   arrives over them.

Together they make one matrix equation: injections = B x angles. Solve it for the
angles, and rule 1 gives you every flow.
"""


def line_flows(lines, strengths, injections):
    """Return a 1-D numpy array with the megawatts on each line.

    lines:      a list of (start, end) pairs. Points are numbered 0, 1, 2 and so on.
    strengths:  one number above 0 for each line. Twice as strong carries twice as much
                for the same angles.
    injections: the megawatts each point puts in: above 0 for a power plant, and below 0
                for a city, which takes power out. They add up to 0.

    A flow is above 0 if the power runs from start to end, and below 0 if it runs the
    other way. Every point can be reached from every other one.
    """
    raise NotImplementedError("Write line_flows")
