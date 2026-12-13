# /// script
# requires-python = ">=3.11"
# dependencies = ["fastmcp==4.2.7", "httpx2>=2.15,<3"]
# ///
"""Expose the running ChronoGeoLab analysis API to a local MCP client over stdio."""

import argparse
import asyncio

import httpx2
from fastmcp import FastMCP


async def serve(api_base: str) -> None:
    async with httpx2.AsyncClient(base_url=api_base.rstrip("/") + "/", timeout=180) as client:
        try:
            response = await client.get("openapi.json")
            response.raise_for_status()
        except httpx2.HTTPError as exc:
            raise SystemExit(
                f"Cannot load {api_base}/openapi.json. Is Flask running? {exc}"
            ) from exc
        server = FastMCP.from_openapi(
            openapi_spec=response.json(),
            client=client,
            name="ChronoGeoLab",
            forward_client_headers=False,
        )
        await server.run_async(transport="stdio", show_banner=False)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--api-base",
        default="http://127.0.0.1:8000/api/v1",
        help="Base URL of the ChronoGeoLab analysis API (including /api/v1).",
    )
    asyncio.run(serve(parser.parse_args().api_base))
