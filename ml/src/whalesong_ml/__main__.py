import argparse
import json
import sys

from .artifacts import acquire


def main():
    parser = argparse.ArgumentParser(description="Download the pinned model and demo WAVs")
    parser.add_argument("command", choices=["acquire"])
    parser.parse_args()
    try:
        print(json.dumps(acquire(), indent=2))
    except Exception as exc:
        print(json.dumps({"error": type(exc).__name__, "message": str(exc)}), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
