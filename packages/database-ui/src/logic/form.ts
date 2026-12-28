// Die Regeln der Formulare liegen in @based/core (store/forms.ts), damit auch der Server Antworten prüfen kann.
export {
  FORM_TYPES, answerFits, answersToRow, formConfig, formDescription, formQuestions, formTitle, hiddenFormProperties, isBlank, parseFormDate, placeRaw,
  setFormDescription, setFormTitle, setQuestionDescription, setQuestionRequired, submitForm, validateAnswer, validateForm,
} from "@based/core";
export type { FormAnswer, FormAnswers, FormConfig, FormQuestion, FormQuestionConfig, PlaceAnswer, SubmitResult } from "@based/core";
