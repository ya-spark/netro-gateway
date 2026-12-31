/**
 * Runs inside Python. It reads one request, and answers on what was the output at the start. What
 * the tool prints goes to the other output, so that the two never mix.
 */
export const harness = String.raw`
import asyncio, inspect, json, os, sys, traceback, types, typing

answer = os.fdopen(os.dup(1), "w", encoding="utf-8")
os.dup2(2, 1)
request = json.loads(sys.stdin.buffer.read().decode("utf-8"))
sys.stdin = open(os.devnull, encoding="utf-8")
file = request["name"] + ".py"


def finish(value):
    json.dump(value, answer, ensure_ascii=False, default=str)
    answer.flush()
    sys.stdout.flush()
    sys.stderr.flush()
    os._exit(0)


def problem(error):
    lines = [str(at.lineno) for at in traceback.extract_tb(error.__traceback__) if at.filename == file]
    line = str(error.lineno) if isinstance(error, SyntaxError) else lines[-1] if lines else None
    said = error.msg if isinstance(error, SyntaxError) else str(error)
    where = "Line " + line + ": " if line else ""
    return where + type(error).__name__ + (": " + said if said else "")


simple = {str: "string", int: "integer", float: "number", bool: "boolean", type(None): "null"}


def schema(kind):
    if kind in simple:
        return {"type": simple[kind]}
    origin, args = typing.get_origin(kind), typing.get_args(kind)
    if origin is typing.Annotated:
        text = [one for one in args[1:] if isinstance(one, str)]
        return {**schema(args[0]), **({"description": text[0]} if text else {})}
    if origin is typing.Literal:
        return {"enum": list(args)}
    if origin in (typing.Union, types.UnionType):
        return {"anyOf": [schema(one) for one in args]}
    if kind is list or origin is list:
        return {"type": "array", **({"items": schema(args[0])} if args else {})}
    if kind is dict or origin is dict:
        return {"type": "object"}
    return {}


try:
    space = {"__name__": "tool", "__file__": file}
    exec(compile(request["code"], file, "exec"), space)
    run = space.get("run")
    if not callable(run):
        finish({"problem": 'The code needs a function called "run".'})
    signature = inspect.signature(run)
    named = (inspect.Parameter.POSITIONAL_OR_KEYWORD, inspect.Parameter.KEYWORD_ONLY)
    if any(one.kind not in named for one in signature.parameters.values()):
        finish({"problem": '"run" can only take named inputs, without * or /.'})
    if request["input"] is None:
        hints = typing.get_type_hints(run, include_extras=True)
        fields, required = {}, []
        for name, one in signature.parameters.items():
            fields[name] = schema(hints.get(name, typing.Any))
            if one.default is inspect.Parameter.empty:
                required.append(name)
            else:
                try:
                    json.dumps(one.default)
                    fields[name]["default"] = one.default
                except (TypeError, ValueError):
                    pass
        finish({"value": {
            "description": inspect.getdoc(run) or "",
            "input": {"type": "object", "properties": fields, "required": required,
                      "additionalProperties": False},
        }})
    try:
        given = signature.bind(**request["input"])
    except TypeError as error:
        finish({"problem": "The inputs do not fit: " + str(error) + "."})
    value = run(*given.args, **given.kwargs)
    if inspect.isawaitable(value):
        async def wait():
            return await value
        value = asyncio.run(wait())
    finish({"value": value})
except SystemExit:
    finish({"problem": "The code ended Python before it was done."})
except BaseException as error:
    finish({"problem": problem(error)})
`;
