# Core Concepts

This page explains the time-geography ideas used across the tools. If you
already know the theory, you can skip to [Getting Started](/guide/getting-started).

## The space-time path

A moving object can be drawn as a line through three dimensions:

- **X** — longitude
- **Y** — latitude
- **Z** — time

A GPS trajectory plotted this way becomes a **space-time path**. The path climbs
as time passes. Near-vertical segments usually mean the subject stayed in one
place. Long, shallow segments usually mean faster movement. The
[3D Trajectory](/tools/trajectory-3d) tool renders this path directly.

## Stations and stays

When a subject lingers in one place, the path forms a near-vertical **station**.
Detecting these **stay points** helps identify activity locations such as home,
work, a school, or a shop.

## The space-time prism

Given two timed anchor points, such as *"I was here at 9:00 and there at
10:00"*, a **space-time prism** describes where the subject could have gone in
between. The result depends on the time budget and the maximum travel speed.
In ChronoGeoLab, **Network + Hull** snaps the two anchors to the nearest usable
roads at zero time cost. Its ground projection is the **potential network
area (PNA)**, the portions of the road network reachable within the time
and activity constraints. A convex hull around each road slice helps show how
reachability changes with time. It can span inaccessible ground between roads.
See [Prism Explorer](/tools/space-time-prism).

A trajectory records one observed path through time. A prism describes all
locations and times allowed by the assumptions.

## Density in space and time

A single trajectory tells one story. Many points together can reveal broader
patterns. **Space-Time Kernel Density Estimation (STKDE)** smooths events into a
continuous 3D density volume, showing where **and when** activity concentrates.
The [STKDE tool](/tools/stkde) renders nested confidence surfaces for those
hotspots.

## The space-time cube

The **space-time cube** discretizes the study area into a grid of cells and
stacks those cells through time slices. Each cube represents one place during
one time interval.

Without an environmental layer, the cube counts how many trajectory points fall
inside each cell. With an environmental field, such as hourly noise or
pollution, each cube can show the mean exposure experienced there. See the
[Space-Time Cube tool](/tools/space-time-cube).

## Normalizing time across subjects

When subjects are tracked on different dates, alignment lets you compare them
on a shared Day 1 timeline. In **3D Trajectory**, **Align Users by First Day
(UTC)** uses midnight UTC on each subject's first recorded day as the origin
and preserves each point's UTC time of day. In **STKDE** and **Space-Time
Cube**, alignment measures elapsed time from each subject's first observation.
