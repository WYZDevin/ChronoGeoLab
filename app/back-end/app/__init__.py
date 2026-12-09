import logging

from flask import Flask
from flask_cors import CORS

__version__ = "1.0.1"


def create_app() -> Flask:
    logging.basicConfig(level=logging.INFO, format="%(name)s %(levelname)s: %(message)s")

    app = Flask(__name__)
    CORS(app)

    from .assistant import register_assistant
    from .routes import api

    app.register_blueprint(api)
    register_assistant(app)

    return app
