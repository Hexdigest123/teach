"""Reads the pages of a PDF: the text layer and a picture of every page.

The text layer of a formula-heavy PDF is not trustworthy for formulas; the pipeline sends
the page pictures to the vision model slot for those pages. This module only does what
needs no model and no system package: pypdfium2 ships PDFium inside its wheel.
"""

PARSER_NAME = "pdfium"
